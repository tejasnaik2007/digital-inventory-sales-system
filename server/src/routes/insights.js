import { Router } from 'express';
import { ApiError } from '../errors.js';
import { asyncHandler, meta, pageParams, productDto, requireId, roundMoney, searchRegex } from '../lib.js';
import { AuditLog, Customer, Notification, Product, Sale, SaleItem, Supplier } from '../models.js';
import { requireAuth, requireRole } from '../middleware.js';
import { renderPdf, sendPdf } from '../pdf.js';
import { buildReport, resolveRange } from '../reports.js';
import { sendCsv } from '../lib.js';

const router = Router();
router.use(requireAuth, requireRole('owner'));

router.get('/dashboard', asyncHandler(async (req, res) => {
  const owner = req.user._id;
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const range = req.query.range === '7d' ? 7 : req.query.range === '12m' ? 365 : 30;
  const chartStart = new Date(now);
  chartStart.setUTCDate(chartStart.getUTCDate() - (range - 1));
  chartStart.setUTCHours(0, 0, 0, 0);

  const [inventory, revenueAgg, monthAgg, lowStock, outOfStock, recentSales, activity, topProducts, salesInRange] = await Promise.all([
    Product.aggregate([
      { $match: { owner, isActive: true } },
      { $group: {
        _id: null,
        products: { $sum: 1 },
        stockQty: { $sum: '$stockQty' },
        inventoryValue: { $sum: { $multiply: ['$stockQty', '$purchasePrice'] } },
      } },
    ]),
    Sale.aggregate([
      { $match: { owner, status: 'completed' } },
      { $group: { _id: null, revenue: { $sum: '$total' } } },
    ]),
    Sale.aggregate([
      { $match: { owner, status: 'completed', soldAt: { $gte: monthStart } } },
      { $group: { _id: null, total: { $sum: '$total' }, count: { $sum: 1 } } },
    ]),
    Product.countDocuments({ owner, isActive: true, stockQty: { $gt: 0 }, $expr: { $lte: ['$stockQty', '$minStock'] } }),
    Product.countDocuments({ owner, isActive: true, stockQty: { $lte: 0 } }),
    Sale.find({ owner }).sort({ soldAt: -1 }).limit(6).populate('customer', 'name'),
    AuditLog.find({ owner }).sort({ createdAt: -1 }).limit(8),
    SaleItem.aggregate([
      { $lookup: { from: 'sales', localField: 'sale', foreignField: '_id', as: 'sale' } },
      { $unwind: '$sale' },
      { $match: { owner, 'sale.owner': owner, 'sale.status': 'completed' } },
      { $group: { _id: '$product', name: { $first: '$name' }, sku: { $first: '$sku' }, qty: { $sum: '$qty' }, revenue: { $sum: '$total' } } },
      { $sort: { qty: -1 } },
      { $limit: 5 },
    ]),
    Sale.aggregate([
      { $match: { owner, status: 'completed', soldAt: { $gte: chartStart } } },
      { $lookup: { from: 'saleitems', localField: '_id', foreignField: 'sale', as: 'items' } },
      { $addFields: { cogs: { $sum: { $map: { input: '$items', as: 'item', in: { $multiply: ['$$item.cost', '$$item.qty'] } } } } } },
      { $group: {
        _id: range === 365
          ? { $dateToString: { format: '%Y-%m', date: '$soldAt' } }
          : { $dateToString: { format: '%Y-%m-%d', date: '$soldAt' } },
        revenue: { $sum: '$total' },
        profit: { $sum: { $subtract: ['$total', '$cogs'] } },
      } },
      { $sort: { _id: 1 } },
    ]),
  ]);
  const stock = inventory[0] || { products: 0, stockQty: 0, inventoryValue: 0 };
  const categories = await Product.aggregate([
    { $match: { owner, isActive: true } },
    { $group: { _id: '$category', stock: { $sum: '$stockQty' }, value: { $sum: { $multiply: ['$stockQty', '$purchasePrice'] } } } },
    { $lookup: { from: 'categories', localField: '_id', foreignField: '_id', as: 'category' } },
    { $limit: 6 },
  ]);
  res.json({
    success: true,
    data: {
      totals: {
        products: stock.products,
        stockQty: stock.stockQty,
        inventoryValue: roundMoney(stock.inventoryValue || 0),
        revenue: roundMoney(revenueAgg[0]?.revenue || 0),
        monthlySales: roundMoney(monthAgg[0]?.total || 0),
        monthlyOrders: monthAgg[0]?.count || 0,
        lowStock,
        outOfStock,
      },
      revenueChart: salesInRange.map((row) => ({
        label: row._id,
        revenue: roundMoney(row.revenue),
        profit: roundMoney(row.profit),
      })),
      inventoryChart: categories.map((row) => ({
        name: row.category?.[0]?.name || 'Uncategorized',
        stock: row.stock,
        value: roundMoney(row.value),
      })),
      topProducts: topProducts.map((row) => ({
        id: row._id,
        name: row.name,
        sku: row.sku,
        qty: row.qty,
        revenue: roundMoney(row.revenue),
      })),
      recentSales: recentSales.map((sale) => ({
        id: sale.id,
        reference: sale.reference,
        total: sale.total,
        status: sale.status,
        soldAt: sale.soldAt,
        customer: sale.customer?.name || 'Walk-in',
      })),
      recentActivity: activity.map((row) => ({
        id: row.id,
        action: row.action,
        entity: row.entity,
        message: row.message,
        createdAt: row.createdAt,
      })),
    },
  });
}));

router.get('/reports/:kind/export', asyncHandler(async (req, res) => {
  const report = await buildReport(req.user._id, req.params.kind, resolveRange(req.query));
  const headers = report.rows[0] ? Object.keys(report.rows[0]) : ['info'];
  if (req.query.format === 'pdf') {
    const buffer = await renderPdf({
      title: `${req.params.kind} report`,
      subtitle: `${new Date(report.from).toISOString().slice(0, 10)} to ${new Date(report.to).toISOString().slice(0, 10)}`,
      summary: Object.entries(report.summary).map(([key, value]) => [key, String(value)]),
      headers,
      rows: report.rows.map((row) => headers.map((key) => row[key])),
    });
    sendPdf(res, buffer, `aurion-${req.params.kind}.pdf`);
    return;
  }
  const rows = [headers, ...report.rows.map((row) => headers.map((key) => row[key]))];
  sendCsv(res, `aurion-${req.params.kind}.csv`, rows);
}));

router.get('/reports/:kind', asyncHandler(async (req, res) => {
  const report = await buildReport(req.user._id, req.params.kind, resolveRange(req.query));
  res.json({ success: true, data: report });
}));

router.get('/notifications', asyncHandler(async (req, res) => {
  const rows = await Notification.find({ owner: req.user._id }).sort({ createdAt: -1 }).limit(50);
  res.json({
    success: true,
    data: rows.map((row) => ({
      id: row.id, type: row.type, title: row.title, body: row.body, read: row.read, link: row.link, createdAt: row.createdAt,
    })),
  });
}));

router.post('/notifications/read-all', asyncHandler(async (req, res) => {
  await Notification.updateMany({ owner: req.user._id, read: false }, { read: true });
  res.json({ success: true });
}));

router.post('/notifications/:id/read', asyncHandler(async (req, res) => {
  const row = await Notification.findOneAndUpdate(
    { _id: requireId(req.params.id, 'Notification not found'), owner: req.user._id },
    { read: true },
    { returnDocument: 'after' },
  );
  if (!row) throw new ApiError(404, 'Notification not found');
  res.json({ success: true, data: { id: row.id, read: true } });
}));

router.get('/activity', asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageParams(req.query);
  const filter = { owner: req.user._id };
  const [rows, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    AuditLog.countDocuments(filter),
  ]);
  res.json({
    success: true,
    data: rows.map((row) => ({ id: row.id, action: row.action, entity: row.entity, message: row.message, createdAt: row.createdAt })),
    meta: meta(page, limit, total),
  });
}));

router.get('/search', asyncHandler(async (req, res) => {
  const term = searchRegex(req.query.q);
  if (!term) {
    res.json({ success: true, data: { products: [], customers: [], suppliers: [], sales: [] } });
    return;
  }
  const owner = req.user._id;
  const [products, customers, suppliers, sales] = await Promise.all([
    Product.find({ owner, isActive: true, $or: [{ name: term }, { sku: term }] }).limit(5),
    Customer.find({ owner, isActive: true, $or: [{ name: term }, { email: term }] }).limit(5),
    Supplier.find({ owner, isActive: true, name: term }).limit(5),
    Sale.find({ owner, reference: term }).limit(5),
  ]);
  res.json({
    success: true,
    data: {
      products: products.map(productDto),
      customers: customers.map((row) => ({ id: row.id, name: row.name, email: row.email })),
      suppliers: suppliers.map((row) => ({ id: row.id, name: row.name })),
      sales: sales.map((row) => ({ id: row.id, reference: row.reference, total: row.total })),
    },
  });
}));

export default router;

import { Router } from 'express';
import { ApiError } from '../errors.js';
import { cancelSale, createPurchase, createSale, hydratePurchase, hydrateSale, receivePurchase } from '../commerce.js';
import { asyncHandler, meta, pageParams, recordAudit, requireId, searchRegex, sendCsv } from '../lib.js';
import { Purchase, Sale } from '../models.js';
import { requireAuth, requireRole, validate } from '../middleware.js';
import { renderPdf, sendPdf } from '../pdf.js';
import { purchaseSchema, saleSchema } from '../schemas.js';

const router = Router();
router.use(requireAuth, requireRole('owner'));

router.get('/sales', asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageParams(req.query);
  const filter = { owner: req.user._id };
  if (req.query.status) filter.status = String(req.query.status);
  const term = searchRegex(req.query.q);
  if (term) filter.reference = term;
  const [rows, total] = await Promise.all([
    Sale.find(filter).populate('customer', 'name').sort({ soldAt: -1 }).skip(skip).limit(limit),
    Sale.countDocuments(filter),
  ]);
  res.json({
    success: true,
    data: rows.map((sale) => ({
      id: sale.id,
      reference: sale.reference,
      customer: sale.customer ? { id: sale.customer._id, name: sale.customer.name } : null,
      total: sale.total,
      paymentMethod: sale.paymentMethod,
      paymentStatus: sale.paymentStatus,
      status: sale.status,
      soldAt: sale.soldAt,
    })),
    meta: meta(page, limit, total),
  });
}));

router.post('/sales', validate(saleSchema), asyncHandler(async (req, res) => {
  const result = await createSale({
    ownerId: req.user._id,
    actorId: req.user._id,
    input: { ...req.body, invoicePrefix: req.user.business?.invoicePrefix || 'INV' },
  });
  if (!result.replayed) {
    await recordAudit(req, { action: 'create', entity: 'sale', entityId: result.sale.id, message: result.sale.reference });
  }
  res.status(result.replayed ? 200 : 201).json({ success: true, data: result.sale, replayed: result.replayed });
}));

router.get('/sales/:id/invoice.pdf', asyncHandler(async (req, res) => {
  const sale = await Sale.findOne({ _id: requireId(req.params.id, 'Sale not found'), owner: req.user._id });
  if (!sale) throw new ApiError(404, 'Sale not found');
  const detail = await hydrateSale(sale);
  const business = req.user.business || {};
  const buffer = await renderPdf({
    title: `Invoice ${detail.reference}`,
    subtitle: business.name || 'Aurion',
    summary: [
      ['Bill to', detail.customer?.name || 'Walk-in customer'],
      ['Date', new Date(detail.soldAt).toISOString().slice(0, 10)],
      ['Status', detail.status],
      ['Payment', `${detail.paymentMethod} / ${detail.paymentStatus}`],
      ['Subtotal', detail.subtotal.toFixed(2)],
      ['Discount', detail.discountAmount.toFixed(2)],
      ['Tax', detail.taxAmount.toFixed(2)],
      ['Total', `${business.currencySymbol || '$'}${detail.total.toFixed(2)}`],
    ],
    headers: ['Item', 'SKU', 'Qty', 'Price', 'Total'],
    rows: detail.items.map((item) => [item.name, item.sku, item.qty, item.price.toFixed(2), item.total.toFixed(2)]),
  });
  sendPdf(res, buffer, `${detail.reference}.pdf`);
}));

router.get('/sales/:id', asyncHandler(async (req, res) => {
  const sale = await Sale.findOne({ _id: requireId(req.params.id, 'Sale not found'), owner: req.user._id });
  if (!sale) throw new ApiError(404, 'Sale not found');
  res.json({ success: true, data: await hydrateSale(sale) });
}));

router.post('/sales/:id/cancel', asyncHandler(async (req, res) => {
  const sale = await cancelSale({
    ownerId: req.user._id,
    actorId: req.user._id,
    saleId: requireId(req.params.id, 'Sale not found'),
  });
  await recordAudit(req, { action: 'cancel', entity: 'sale', entityId: sale.id, message: `Cancelled ${sale.reference}` });
  res.json({ success: true, data: sale });
}));

router.get('/sales-export', asyncHandler(async (req, res) => {
  const sales = await Sale.find({ owner: req.user._id }).sort({ soldAt: -1 }).limit(5000);
  const rows = [['reference', 'date', 'total', 'status', 'paymentMethod', 'paymentStatus']];
  for (const sale of sales) {
    rows.push([sale.reference, sale.soldAt.toISOString(), sale.total, sale.status, sale.paymentMethod, sale.paymentStatus]);
  }
  sendCsv(res, 'aurion-sales.csv', rows);
}));

router.get('/purchases', asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageParams(req.query);
  const filter = { owner: req.user._id };
  if (req.query.status) filter.status = String(req.query.status);
  const term = searchRegex(req.query.q);
  if (term) filter.reference = term;
  const [rows, total] = await Promise.all([
    Purchase.find(filter).populate('supplier', 'name').sort({ orderedAt: -1 }).skip(skip).limit(limit),
    Purchase.countDocuments(filter),
  ]);
  res.json({
    success: true,
    data: rows.map((purchase) => ({
      id: purchase.id,
      reference: purchase.reference,
      supplier: purchase.supplier ? { id: purchase.supplier._id, name: purchase.supplier.name } : null,
      total: purchase.total,
      status: purchase.status,
      orderedAt: purchase.orderedAt,
      receivedAt: purchase.receivedAt,
    })),
    meta: meta(page, limit, total),
  });
}));

router.post('/purchases', validate(purchaseSchema), asyncHandler(async (req, res) => {
  const result = await createPurchase({ ownerId: req.user._id, actorId: req.user._id, input: req.body });
  if (!result.replayed) {
    await recordAudit(req, { action: 'create', entity: 'purchase', entityId: result.purchase.id, message: result.purchase.reference });
  }
  res.status(result.replayed ? 200 : 201).json({ success: true, data: result.purchase, replayed: result.replayed });
}));

router.get('/purchases/:id', asyncHandler(async (req, res) => {
  const purchase = await Purchase.findOne({ _id: requireId(req.params.id, 'Purchase not found'), owner: req.user._id });
  if (!purchase) throw new ApiError(404, 'Purchase not found');
  res.json({ success: true, data: await hydratePurchase(purchase) });
}));

router.post('/purchases/:id/receive', asyncHandler(async (req, res) => {
  const purchase = await receivePurchase({
    ownerId: req.user._id,
    actorId: req.user._id,
    purchaseId: requireId(req.params.id, 'Purchase not found'),
  });
  await recordAudit(req, { action: 'receive', entity: 'purchase', entityId: purchase._id, message: `Received ${purchase.reference}` });
  res.json({ success: true, data: await hydratePurchase(purchase) });
}));

export default router;

import { ApiError } from './errors.js';
import { roundMoney } from './lib.js';
import { InventoryTransaction, Product, Purchase, Sale, SaleItem } from './models.js';

export function resolveRange(query) {
  const now = new Date();
  if (query.from || query.to) {
    const start = query.from ? new Date(query.from) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const end = query.to ? new Date(query.to) : now;
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new ApiError(400, 'Invalid date range');
    if (query.to && /^\d{4}-\d{2}-\d{2}$/.test(String(query.to))) end.setUTCHours(23, 59, 59, 999);
    return { start, end, label: 'custom' };
  }
  const period = ['daily', 'weekly', 'monthly', 'annual'].includes(query.period) ? query.period : 'monthly';
  const start = new Date(now);
  if (period === 'daily') start.setUTCHours(0, 0, 0, 0);
  else if (period === 'weekly') {
    start.setUTCDate(start.getUTCDate() - 6);
    start.setUTCHours(0, 0, 0, 0);
  } else if (period === 'annual') {
    start.setUTCMonth(0, 1);
    start.setUTCHours(0, 0, 0, 0);
  } else {
    start.setUTCDate(1);
    start.setUTCHours(0, 0, 0, 0);
  }
  return { start, end: now, label: period };
}

export async function buildReport(ownerId, kind, range) {
  const owner = ownerId;
  const matchSales = { owner, status: 'completed', soldAt: { $gte: range.start, $lte: range.end } };
  if (kind === 'sales' || kind === 'revenue' || kind === 'profit') {
    const sales = await Sale.find(matchSales).sort({ soldAt: 1 }).limit(5000);
    const ids = sales.map((sale) => sale._id);
    const items = await SaleItem.find({ owner, sale: { $in: ids } });
    const cogs = roundMoney(items.reduce((sum, item) => sum + item.cost * item.qty, 0));
    const revenue = roundMoney(sales.reduce((sum, sale) => sum + sale.total, 0));
    const buckets = new Map();
    for (const sale of sales) {
      const key = sale.soldAt.toISOString().slice(0, 10);
      const bucket = buckets.get(key) || { label: key, revenue: 0, orders: 0 };
      bucket.revenue = roundMoney(bucket.revenue + sale.total);
      bucket.orders += 1;
      buckets.set(key, bucket);
    }
    return {
      kind,
      period: range.label,
      from: range.start,
      to: range.end,
      summary: {
        orders: sales.length,
        revenue,
        cogs,
        profit: roundMoney(revenue - cogs),
      },
      series: [...buckets.values()],
      rows: sales.map((sale) => ({
        id: sale.id,
        reference: sale.reference,
        date: sale.soldAt,
        total: sale.total,
        paymentMethod: sale.paymentMethod,
      })),
    };
  }
  if (kind === 'inventory') {
    const products = await Product.find({ owner, isActive: true }).sort({ name: 1 });
    const value = roundMoney(products.reduce((sum, product) => sum + product.stockQty * product.purchasePrice, 0));
    return {
      kind,
      period: range.label,
      from: range.start,
      to: range.end,
      summary: {
        products: products.length,
        stockQty: products.reduce((sum, product) => sum + product.stockQty, 0),
        inventoryValue: value,
        lowStock: products.filter((product) => product.stockQty > 0 && product.stockQty <= product.minStock).length,
        outOfStock: products.filter((product) => product.stockQty <= 0).length,
      },
      series: products.slice(0, 12).map((product) => ({
        label: product.name,
        stock: product.stockQty,
        value: roundMoney(product.stockQty * product.purchasePrice),
      })),
      rows: products.map((product) => ({
        name: product.name,
        sku: product.sku,
        stockQty: product.stockQty,
        purchasePrice: product.purchasePrice,
        value: roundMoney(product.stockQty * product.purchasePrice),
      })),
    };
  }
  if (kind === 'purchases') {
    const purchases = await Purchase.find({
      owner,
      status: 'received',
      receivedAt: { $gte: range.start, $lte: range.end },
    }).populate('supplier', 'name').sort({ receivedAt: 1 });
    return {
      kind,
      period: range.label,
      from: range.start,
      to: range.end,
      summary: {
        orders: purchases.length,
        spend: roundMoney(purchases.reduce((sum, row) => sum + row.total, 0)),
      },
      series: purchases.map((row) => ({ label: row.reference, spend: row.total })),
      rows: purchases.map((row) => ({
        reference: row.reference,
        supplier: row.supplier?.name || '',
        total: row.total,
        receivedAt: row.receivedAt,
      })),
    };
  }
  if (kind === 'movements') {
    const movements = await InventoryTransaction.find({
      owner,
      createdAt: { $gte: range.start, $lte: range.end },
    }).populate('product', 'name sku').sort({ createdAt: -1 }).limit(1000);
    return {
      kind,
      period: range.label,
      from: range.start,
      to: range.end,
      summary: { movements: movements.length },
      series: [],
      rows: movements.map((row) => ({
        date: row.createdAt,
        product: row.product?.name || '',
        sku: row.product?.sku || '',
        type: row.type,
        quantityChange: row.quantityChange,
        stockAfter: row.stockAfter,
        reason: row.reason,
      })),
    };
  }
  if (kind === 'bestsellers') {
    const sales = await Sale.find(matchSales).select('_id');
    const rows = await SaleItem.aggregate([
      { $match: { owner, sale: { $in: sales.map((sale) => sale._id) } } },
      { $group: { _id: '$product', name: { $first: '$name' }, sku: { $first: '$sku' }, qty: { $sum: '$qty' }, revenue: { $sum: '$total' } } },
      { $sort: { qty: -1 } },
      { $limit: 20 },
    ]);
    return {
      kind,
      period: range.label,
      from: range.start,
      to: range.end,
      summary: { products: rows.length },
      series: rows.map((row) => ({ label: row.name, qty: row.qty, revenue: roundMoney(row.revenue) })),
      rows: rows.map((row) => ({ name: row.name, sku: row.sku, qty: row.qty, revenue: roundMoney(row.revenue) })),
    };
  }
  throw new ApiError(404, 'Unknown report');
}

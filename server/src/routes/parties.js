import { Router } from 'express';
import { ApiError } from '../errors.js';
import { asyncHandler, meta, pageParams, recordAudit, requireId, roundMoney, searchRegex } from '../lib.js';
import { Customer, Product, Purchase, Sale, Supplier } from '../models.js';
import { requireAuth, requireRole, validate } from '../middleware.js';
import { partySchema } from '../schemas.js';

const router = Router();
router.use(requireAuth, requireRole('owner'));

function partyDto(row) {
  return {
    id: row.id,
    name: row.name,
    company: row.company || '',
    email: row.email || '',
    phone: row.phone || '',
    address: row.address || '',
    notes: row.notes || '',
    isActive: row.isActive,
    createdAt: row.createdAt,
  };
}

router.get('/suppliers', asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageParams(req.query);
  const filter = { owner: req.user._id, isActive: true };
  const term = searchRegex(req.query.q);
  if (term) filter.$or = [{ name: term }, { company: term }, { email: term }, { phone: term }];
  const [rows, total] = await Promise.all([
    Supplier.find(filter).sort({ name: 1 }).skip(skip).limit(limit),
    Supplier.countDocuments(filter),
  ]);
  res.json({ success: true, data: rows.map(partyDto), meta: meta(page, limit, total) });
}));

router.post('/suppliers', validate(partySchema), asyncHandler(async (req, res) => {
  const row = await Supplier.create({ owner: req.user._id, ...req.body });
  await recordAudit(req, { action: 'create', entity: 'supplier', entityId: row._id, message: row.name });
  res.status(201).json({ success: true, data: partyDto(row) });
}));

router.put('/suppliers/:id', validate(partySchema), asyncHandler(async (req, res) => {
  const row = await Supplier.findOneAndUpdate(
    { _id: requireId(req.params.id, 'Supplier not found'), owner: req.user._id, isActive: true },
    req.body,
    { returnDocument: 'after' },
  );
  if (!row) throw new ApiError(404, 'Supplier not found');
  res.json({ success: true, data: partyDto(row) });
}));

router.delete('/suppliers/:id', asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, 'Supplier not found');
  const [products, purchases] = await Promise.all([
    Product.countDocuments({ owner: req.user._id, supplier: id, isActive: true }),
    Purchase.countDocuments({ owner: req.user._id, supplier: id }),
  ]);
  if (products || purchases) throw new ApiError(409, 'This supplier is used by products or purchases');
  const row = await Supplier.findOneAndDelete({ _id: id, owner: req.user._id });
  if (!row) throw new ApiError(404, 'Supplier not found');
  res.json({ success: true, message: 'Supplier deleted' });
}));

router.get('/suppliers/:id/report', asyncHandler(async (req, res) => {
  const supplier = await Supplier.findOne({ _id: requireId(req.params.id, 'Supplier not found'), owner: req.user._id });
  if (!supplier) throw new ApiError(404, 'Supplier not found');
  const purchases = await Purchase.find({ owner: req.user._id, supplier: supplier._id }).sort({ orderedAt: -1 }).limit(50);
  const received = purchases.filter((row) => row.status === 'received');
  res.json({
    success: true,
    data: {
      supplier: partyDto(supplier),
      orders: purchases.length,
      received: received.length,
      receivedValue: roundMoney(received.reduce((sum, row) => sum + row.total, 0)),
      history: purchases.map((row) => ({
        id: row.id,
        reference: row.reference,
        total: row.total,
        status: row.status,
        orderedAt: row.orderedAt,
      })),
    },
  });
}));

router.get('/customers', asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageParams(req.query);
  const filter = { owner: req.user._id };
  if (req.query.active !== 'all') filter.isActive = req.query.active === 'false' ? false : true;
  const term = searchRegex(req.query.q);
  if (term) filter.$or = [{ name: term }, { email: term }, { phone: term }];
  const [rows, total] = await Promise.all([
    Customer.find(filter).sort({ name: 1 }).skip(skip).limit(limit),
    Customer.countDocuments(filter),
  ]);
  const ids = rows.map((row) => row._id);
  const spent = await Sale.aggregate([
    { $match: { owner: req.user._id, customer: { $in: ids }, status: 'completed' } },
    { $group: { _id: '$customer', total: { $sum: '$total' }, orders: { $sum: 1 } } },
  ]);
  const byCustomer = new Map(spent.map((row) => [String(row._id), row]));
  res.json({
    success: true,
    data: rows.map((row) => {
      const stats = byCustomer.get(String(row._id));
      return { ...partyDto(row), totalSpent: roundMoney(stats?.total || 0), orders: stats?.orders || 0 };
    }),
    meta: meta(page, limit, total),
  });
}));

router.post('/customers', validate(partySchema), asyncHandler(async (req, res) => {
  const row = await Customer.create({ owner: req.user._id, ...req.body });
  await recordAudit(req, { action: 'create', entity: 'customer', entityId: row._id, message: row.name });
  res.status(201).json({ success: true, data: partyDto(row) });
}));

router.get('/customers/:id', asyncHandler(async (req, res) => {
  const customer = await Customer.findOne({ _id: requireId(req.params.id, 'Customer not found'), owner: req.user._id });
  if (!customer) throw new ApiError(404, 'Customer not found');
  const sales = await Sale.find({ owner: req.user._id, customer: customer._id }).sort({ soldAt: -1 }).limit(100);
  const completed = sales.filter((sale) => sale.status === 'completed');
  res.json({
    success: true,
    data: {
      ...partyDto(customer),
      totalSpent: roundMoney(completed.reduce((sum, sale) => sum + sale.total, 0)),
      orders: completed.length,
      sales: sales.map((sale) => ({
        id: sale.id,
        reference: sale.reference,
        total: sale.total,
        status: sale.status,
        soldAt: sale.soldAt,
      })),
    },
  });
}));

router.put('/customers/:id', validate(partySchema), asyncHandler(async (req, res) => {
  const row = await Customer.findOneAndUpdate(
    { _id: requireId(req.params.id, 'Customer not found'), owner: req.user._id },
    req.body,
    { returnDocument: 'after' },
  );
  if (!row) throw new ApiError(404, 'Customer not found');
  res.json({ success: true, data: partyDto(row) });
}));

router.delete('/customers/:id', asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, 'Customer not found');
  const customer = await Customer.findOne({ _id: id, owner: req.user._id });
  if (!customer) throw new ApiError(404, 'Customer not found');
  const sales = await Sale.countDocuments({ owner: req.user._id, customer: id });
  if (sales && req.query.soft !== 'true') {
    throw new ApiError(409, 'This customer has sales. Archive them instead of deleting.', undefined, 'CUSTOMER_HAS_SALES');
  }
  if (sales || req.query.soft === 'true') {
    customer.isActive = false;
    customer.deletedAt = new Date();
    await customer.save();
    res.json({ success: true, data: { archived: true } });
    return;
  }
  await customer.deleteOne();
  res.json({ success: true, message: 'Customer deleted' });
}));

export default router;

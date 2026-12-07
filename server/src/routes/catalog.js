import crypto from 'node:crypto';
import { Router } from 'express';
import { ApiError } from '../errors.js';
import { adjustStock, makeSku, recordOpeningStock } from '../commerce.js';
import {
  asyncHandler,
  meta,
  pageParams,
  parseCsv,
  productDto,
  recordAudit,
  requireId,
  searchRegex,
  sendCsv,
} from '../lib.js';
import { Category, InventoryTransaction, Product, PurchaseItem, SaleItem, Supplier } from '../models.js';
import { requireAuth, requireRole, validate } from '../middleware.js';
import { adjustSchema, categorySchema, productSchema, productUpdateSchema } from '../schemas.js';
import { csvUpload, deleteImage, imageUpload, uploadImage } from '../uploads.js';

const router = Router();
router.use(requireAuth, requireRole('owner'));

async function ownedCategory(owner, id) {
  if (!id) return null;
  const category = await Category.findOne({ _id: requireId(id, 'Category not found'), owner, isActive: true });
  if (!category) throw new ApiError(400, 'Category not found');
  return category;
}

async function ownedSupplier(owner, id) {
  if (!id) return null;
  const supplier = await Supplier.findOne({ _id: requireId(id, 'Supplier not found'), owner, isActive: true });
  if (!supplier) throw new ApiError(400, 'Supplier not found');
  return supplier;
}

router.get('/categories', asyncHandler(async (req, res) => {
  const rows = await Category.find({ owner: req.user._id }).sort({ name: 1 });
  res.json({ success: true, data: rows.map((row) => ({ id: row.id, name: row.name, description: row.description, isActive: row.isActive })) });
}));

router.post('/categories', validate(categorySchema), asyncHandler(async (req, res) => {
  const row = await Category.create({ owner: req.user._id, name: req.body.name, description: req.body.description });
  await recordAudit(req, { action: 'create', entity: 'category', entityId: row._id, message: `Category ${row.name}` });
  res.status(201).json({ success: true, data: { id: row.id, name: row.name, description: row.description, isActive: row.isActive } });
}));

router.put('/categories/:id', validate(categorySchema), asyncHandler(async (req, res) => {
  const row = await Category.findOneAndUpdate(
    { _id: requireId(req.params.id, 'Category not found'), owner: req.user._id },
    { name: req.body.name, description: req.body.description },
    { returnDocument: 'after' },
  );
  if (!row) throw new ApiError(404, 'Category not found');
  res.json({ success: true, data: { id: row.id, name: row.name, description: row.description, isActive: row.isActive } });
}));

router.delete('/categories/:id', asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, 'Category not found');
  const used = await Product.countDocuments({ owner: req.user._id, category: id, isActive: true });
  if (used) throw new ApiError(409, 'This category still has products');
  const row = await Category.findOneAndDelete({ _id: id, owner: req.user._id });
  if (!row) throw new ApiError(404, 'Category not found');
  res.json({ success: true, message: 'Category deleted' });
}));

router.get('/products/export', asyncHandler(async (req, res) => {
  const products = await Product.find({ owner: req.user._id, isActive: true }).populate('category', 'name').populate('supplier', 'name').sort({ name: 1 });
  const rows = [['name', 'sku', 'barcode', 'category', 'supplier', 'purchasePrice', 'sellingPrice', 'stockQty', 'minStock', 'description']];
  for (const product of products) {
    rows.push([
      product.name,
      product.sku,
      product.barcode,
      product.category?.name || '',
      product.supplier?.name || '',
      product.purchasePrice,
      product.sellingPrice,
      product.stockQty,
      product.minStock,
      product.description,
    ]);
  }
  sendCsv(res, 'aurion-products.csv', rows);
}));

router.post('/products/import', csvUpload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'Choose a CSV file');
  const table = parseCsv(req.file.buffer.toString('utf8'));
  if (table.length < 2) throw new ApiError(400, 'The CSV needs a header and at least one row');
  const header = table[0].map((cell) => cell.trim().toLowerCase());
  const index = (name) => header.indexOf(name);
  for (const required of ['name', 'purchaseprice', 'sellingprice', 'stockqty']) {
    if (!header.includes(required)) throw new ApiError(400, `Missing column ${required}`);
  }
  const errors = [];
  const parsed = [];
  table.slice(1).forEach((row, offset) => {
    const line = offset + 2;
    const pick = (name) => (index(name) >= 0 ? String(row[index(name)] || '').trim() : '');
    const name = pick('name');
    const purchasePrice = Number(pick('purchaseprice'));
    const sellingPrice = Number(pick('sellingprice'));
    const stockQty = Number(pick('stockqty'));
    const minStock = Number(pick('minstock') || 0);
    if (!name) errors.push({ field: `row ${line}`, message: 'Name is required' });
    if (!Number.isFinite(purchasePrice) || purchasePrice < 0) errors.push({ field: `row ${line}`, message: 'Invalid purchase price' });
    if (!Number.isFinite(sellingPrice) || sellingPrice < 0) errors.push({ field: `row ${line}`, message: 'Invalid selling price' });
    if (!Number.isInteger(stockQty) || stockQty < 0) errors.push({ field: `row ${line}`, message: 'Stock must be a whole number' });
    if (!Number.isInteger(minStock) || minStock < 0) errors.push({ field: `row ${line}`, message: 'Minimum stock must be a whole number' });
    parsed.push({
      line,
      name,
      sku: pick('sku').toUpperCase(),
      barcode: pick('barcode'),
      category: pick('category'),
      supplier: pick('supplier'),
      purchasePrice,
      sellingPrice,
      stockQty,
      minStock,
      description: pick('description'),
    });
  });
  if (errors.length) throw new ApiError(400, 'The CSV has invalid rows', errors);
  const created = [];
  for (const row of parsed) {
    let categoryId;
    if (row.category) {
      let category = await Category.findOne({ owner: req.user._id, name: row.category });
      if (!category) category = await Category.create({ owner: req.user._id, name: row.category });
      categoryId = category._id;
    }
    let supplierId;
    if (row.supplier) {
      let supplier = await Supplier.findOne({ owner: req.user._id, name: row.supplier });
      if (!supplier) supplier = await Supplier.create({ owner: req.user._id, name: row.supplier });
      supplierId = supplier._id;
    }
    const sku = row.sku || `SKU-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const duplicate = await Product.findOne({ owner: req.user._id, sku });
    if (duplicate) throw new ApiError(409, `SKU ${sku} already exists on row ${row.line}`);
    const product = await Product.create({
      owner: req.user._id,
      name: row.name,
      sku,
      barcode: row.barcode,
      category: categoryId,
      supplier: supplierId,
      description: row.description,
      purchasePrice: row.purchasePrice,
      sellingPrice: row.sellingPrice,
      stockQty: row.stockQty,
      minStock: row.minStock,
    });
    await recordOpeningStock({
      ownerId: req.user._id,
      actorId: req.user._id,
      product,
      quantity: row.stockQty,
      type: 'import',
      reason: 'CSV import',
    });
    created.push(product.id);
  }
  await recordAudit(req, { action: 'import', entity: 'product', message: `Imported ${created.length} products` });
  res.status(201).json({ success: true, data: { imported: created.length } });
}));

router.get('/products', asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageParams(req.query);
  const filter = { owner: req.user._id, isActive: true };
  const term = searchRegex(req.query.q);
  if (term) filter.$or = [{ name: term }, { sku: term }, { barcode: term }];
  if (req.query.category) filter.category = requireId(req.query.category, 'Category not found');
  if (req.query.supplier) filter.supplier = requireId(req.query.supplier, 'Supplier not found');
  if (req.query.stock === 'out') filter.stockQty = { $lte: 0 };
  if (req.query.stock === 'low') {
    filter.stockQty = { $gt: 0 };
    filter.$expr = { $lte: ['$stockQty', '$minStock'] };
  }
  if (req.query.stock === 'in') filter.$expr = { $gt: ['$stockQty', '$minStock'] };
  const sorts = { name: 'name', sku: 'sku', stock: 'stockQty', price: 'sellingPrice', created: 'createdAt' };
  const sortField = sorts[req.query.sort] || 'createdAt';
  const direction = req.query.order === 'asc' ? 1 : -1;
  const [rows, total] = await Promise.all([
    Product.find(filter).populate('category', 'name').populate('supplier', 'name').sort({ [sortField]: direction }).skip(skip).limit(limit),
    Product.countDocuments(filter),
  ]);
  res.json({ success: true, data: rows.map(productDto), meta: meta(page, limit, total) });
}));

router.get('/products/:id', asyncHandler(async (req, res) => {
  const product = await Product.findOne({ _id: requireId(req.params.id, 'Product not found'), owner: req.user._id })
    .populate('category', 'name').populate('supplier', 'name');
  if (!product || !product.isActive) throw new ApiError(404, 'Product not found');
  res.json({ success: true, data: productDto(product) });
}));

router.post('/products', validate(productSchema), asyncHandler(async (req, res) => {
  const category = await ownedCategory(req.user._id, req.body.categoryId);
  const supplier = await ownedSupplier(req.user._id, req.body.supplierId);
  const sku = (req.body.sku || makeSku()).toUpperCase();
  const product = await Product.create({
    owner: req.user._id,
    name: req.body.name,
    sku,
    barcode: req.body.barcode || '',
    category: category?._id,
    supplier: supplier?._id,
    description: req.body.description,
    purchasePrice: req.body.purchasePrice,
    sellingPrice: req.body.sellingPrice,
    stockQty: req.body.stockQty,
    minStock: req.body.minStock,
  });
  await recordOpeningStock({ ownerId: req.user._id, actorId: req.user._id, product, quantity: product.stockQty, reason: 'Opening stock' });
  await recordAudit(req, { action: 'create', entity: 'product', entityId: product._id, message: `Product ${product.name}` });
  const fresh = await Product.findById(product._id).populate('category', 'name').populate('supplier', 'name');
  res.status(201).json({ success: true, data: productDto(fresh) });
}));

router.put('/products/:id', validate(productUpdateSchema), asyncHandler(async (req, res) => {
  const category = await ownedCategory(req.user._id, req.body.categoryId);
  const supplier = await ownedSupplier(req.user._id, req.body.supplierId);
  const product = await Product.findOne({ _id: requireId(req.params.id, 'Product not found'), owner: req.user._id, isActive: true });
  if (!product) throw new ApiError(404, 'Product not found');
  product.name = req.body.name;
  product.sku = (req.body.sku || product.sku).toUpperCase();
  product.barcode = req.body.barcode || '';
  product.category = category?._id;
  product.supplier = supplier?._id;
  product.description = req.body.description;
  product.purchasePrice = req.body.purchasePrice;
  product.sellingPrice = req.body.sellingPrice;
  product.minStock = req.body.minStock;
  await product.save();
  await recordAudit(req, { action: 'update', entity: 'product', entityId: product._id, message: `Updated ${product.name}` });
  const fresh = await Product.findById(product._id).populate('category', 'name').populate('supplier', 'name');
  res.json({ success: true, data: productDto(fresh) });
}));

router.delete('/products/:id', asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, 'Product not found');
  const product = await Product.findOne({ _id: id, owner: req.user._id, isActive: true });
  if (!product) throw new ApiError(404, 'Product not found');
  const [sales, purchases] = await Promise.all([
    SaleItem.countDocuments({ owner: req.user._id, product: id }),
    PurchaseItem.countDocuments({ owner: req.user._id, product: id }),
  ]);
  if (sales || purchases) {
    product.isActive = false;
    await product.save();
    res.json({ success: true, message: 'Product archived because it has history', data: { archived: true } });
    return;
  }
  await deleteImage(product.imagePublicId);
  await Product.deleteOne({ _id: id, owner: req.user._id });
  await InventoryTransaction.deleteMany({ owner: req.user._id, product: id });
  res.json({ success: true, message: 'Product deleted' });
}));

router.post('/products/:id/image', imageUpload.single('image'), asyncHandler(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'Choose an image');
  const product = await Product.findOne({ _id: requireId(req.params.id, 'Product not found'), owner: req.user._id, isActive: true });
  if (!product) throw new ApiError(404, 'Product not found');
  const uploaded = await uploadImage(req.file.buffer, `products/${req.user.id}`);
  const previous = product.imagePublicId;
  product.imageUrl = uploaded.url;
  product.imagePublicId = uploaded.publicId;
  await product.save();
  if (previous && previous !== uploaded.publicId) await deleteImage(previous);
  res.json({ success: true, data: { imageUrl: product.imageUrl } });
}));

router.delete('/products/:id/image', asyncHandler(async (req, res) => {
  const product = await Product.findOne({ _id: requireId(req.params.id, 'Product not found'), owner: req.user._id });
  if (!product) throw new ApiError(404, 'Product not found');
  await deleteImage(product.imagePublicId);
  product.imageUrl = '';
  product.imagePublicId = '';
  await product.save();
  res.json({ success: true, message: 'Image removed' });
}));

router.post('/products/:id/stock', validate(adjustSchema), asyncHandler(async (req, res) => {
  const product = await adjustStock({
    ownerId: req.user._id,
    actorId: req.user._id,
    productId: requireId(req.params.id, 'Product not found'),
    mode: req.body.mode,
    quantity: req.body.quantity,
    reason: req.body.reason,
  });
  await recordAudit(req, { action: 'adjust_stock', entity: 'product', entityId: product._id, message: req.body.reason });
  const fresh = await Product.findById(product._id).populate('category', 'name').populate('supplier', 'name');
  res.json({ success: true, data: productDto(fresh) });
}));

router.get('/products/:id/movements', asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, 'Product not found');
  const product = await Product.findOne({ _id: id, owner: req.user._id });
  if (!product) throw new ApiError(404, 'Product not found');
  const { page, limit, skip } = pageParams(req.query);
  const filter = { owner: req.user._id, product: id };
  const [rows, total] = await Promise.all([
    InventoryTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    InventoryTransaction.countDocuments(filter),
  ]);
  res.json({
    success: true,
    data: rows.map((row) => ({
      id: row.id,
      type: row.type,
      quantityChange: row.quantityChange,
      stockAfter: row.stockAfter,
      reason: row.reason,
      createdAt: row.createdAt,
    })),
    meta: meta(page, limit, total),
  });
}));

router.get('/inventory/movements', asyncHandler(async (req, res) => {
  const { page, limit, skip } = pageParams(req.query);
  const filter = { owner: req.user._id };
  if (req.query.productId) filter.product = requireId(req.query.productId, 'Product not found');
  if (req.query.type) filter.type = String(req.query.type);
  const [rows, total] = await Promise.all([
    InventoryTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('product', 'name sku'),
    InventoryTransaction.countDocuments(filter),
  ]);
  res.json({
    success: true,
    data: rows.map((row) => ({
      id: row.id,
      type: row.type,
      quantityChange: row.quantityChange,
      stockAfter: row.stockAfter,
      reason: row.reason,
      product: row.product ? { id: row.product._id, name: row.product.name, sku: row.product.sku } : null,
      createdAt: row.createdAt,
    })),
    meta: meta(page, limit, total),
  });
}));

router.get('/inventory/alerts', asyncHandler(async (req, res) => {
  const products = await Product.find({ owner: req.user._id, isActive: true }).sort({ stockQty: 1 });
  const alerts = products
    .filter((product) => product.stockQty <= product.minStock)
    .map(productDto);
  res.json({ success: true, data: alerts });
}));

export default router;

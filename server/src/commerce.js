import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { ApiError } from './errors.js';
import { calculateSale, fromCents, toCents } from './lib.js';
import {
  Counter,
  Customer,
  InventoryTransaction,
  Notification,
  Product,
  Purchase,
  PurchaseItem,
  Sale,
  SaleItem,
  Supplier,
  User,
} from './models.js';
import { sendMail } from './mailer.js';
import { config } from './config.js';

let transactionSupport;

export async function supportsTransactions() {
  if (transactionSupport !== undefined) return transactionSupport;
  const hello = await mongoose.connection.db.command({ hello: 1 });
  transactionSupport = Boolean(hello.setName || hello.msg === 'isdbgrid');
  return transactionSupport;
}

export async function withTxn(work) {
  if (!(await supportsTransactions())) return work(null);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

function opt(session) {
  return session ? { session } : {};
}

async function findOne(model, filter, session) {
  const query = model.findOne(filter);
  if (session) query.session(session);
  return query;
}

export async function nextReference(ownerId, key, prefix, session) {
  const counter = await Counter.findOneAndUpdate(
    { owner: ownerId, key },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', ...opt(session) },
  );
  return `${prefix}-${new Date().getUTCFullYear()}-${String(counter.seq).padStart(5, '0')}`;
}

export function makeSku() {
  return `SKU-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function mergeQty(items) {
  const map = new Map();
  for (const item of items) {
    const id = String(item.productId);
    map.set(id, (map.get(id) || 0) + Number(item.qty));
  }
  return [...map.entries()].map(([productId, qty]) => ({ productId, qty }));
}

async function notifyStock(ownerId, productIds) {
  const products = await Product.find({ _id: { $in: productIds }, owner: ownerId, isActive: true });
  const owner = await User.findById(ownerId);
  for (const product of products) {
    const type = product.stockQty <= 0 ? 'out_of_stock' : product.stockQty <= product.minStock ? 'low_stock' : null;
    if (!type || owner?.preferences?.notifications?.lowStock === false) continue;
    const existing = await Notification.findOne({
      owner: ownerId,
      type,
      read: false,
      'meta.productId': String(product._id),
    });
    if (existing) continue;
    const title = type === 'out_of_stock' ? `${product.name} is out of stock` : `${product.name} is low on stock`;
    const body = `On hand: ${product.stockQty}. Minimum: ${product.minStock}.`;
    await Notification.create({
      owner: ownerId,
      type,
      title,
      body,
      link: `/inventory/${product.id}`,
      meta: { productId: String(product._id) },
    });
    if (owner?.preferences?.notifications?.email && config.smtp.host) {
      try {
        await sendMail({ to: owner.email, subject: title, text: body });
      } catch (err) {
        console.error(JSON.stringify({ level: 'error', msg: 'low_stock_email_failed', error: err.message }));
      }
    }
  }
}

export async function hydrateSale(sale) {
  const doc = await Sale.findById(sale._id).populate('customer', 'name email phone').lean();
  if (!doc) throw new ApiError(404, 'Sale not found');
  const items = await SaleItem.find({ sale: doc._id, owner: doc.owner }).lean();
  return {
    id: doc._id,
    reference: doc.reference,
    customer: doc.customer
      ? { id: doc.customer._id, name: doc.customer.name, email: doc.customer.email, phone: doc.customer.phone }
      : null,
    items: items.map((item) => ({
      id: item._id,
      productId: item.product,
      name: item.name,
      sku: item.sku,
      qty: item.qty,
      price: item.price,
      cost: item.cost,
      total: item.total,
    })),
    subtotal: doc.subtotal,
    discountType: doc.discountType,
    discountValue: doc.discountValue,
    discountAmount: doc.discountAmount,
    taxRate: doc.taxRate,
    taxAmount: doc.taxAmount,
    total: doc.total,
    amountPaid: doc.amountPaid,
    paymentMethod: doc.paymentMethod,
    paymentStatus: doc.paymentStatus,
    status: doc.status,
    notes: doc.notes,
    soldAt: doc.soldAt,
    cancelledAt: doc.cancelledAt,
    createdAt: doc.createdAt,
  };
}

function paidAmount(status, total, amountPaid) {
  if (status === 'paid') return total;
  if (status === 'unpaid') return 0;
  const paid = Number(amountPaid ?? 0);
  if (!(paid > 0) || toCents(paid) >= toCents(total)) {
    throw new ApiError(400, 'Partial payment must be greater than zero and less than the total');
  }
  return fromCents(toCents(paid));
}

export async function createSale({ ownerId, actorId, input }) {
  if (input.idempotencyKey) {
    const existing = await Sale.findOne({ owner: ownerId, idempotencyKey: input.idempotencyKey });
    if (existing) return { sale: await hydrateSale(existing), replayed: true };
  }
  const merged = mergeQty(input.items);
  const products = await Product.find({
    _id: { $in: merged.map((item) => item.productId) },
    owner: ownerId,
    isActive: true,
  });
  const byId = new Map(products.map((product) => [String(product._id), product]));
  const lines = merged.map((item) => {
    const product = byId.get(String(item.productId));
    if (!product) throw new ApiError(400, 'One or more products are unavailable');
    return {
      product: product._id,
      name: product.name,
      sku: product.sku,
      qty: item.qty,
      price: product.sellingPrice,
      cost: product.purchasePrice,
    };
  });
  if (input.customerId) {
    const customer = await Customer.findOne({ _id: input.customerId, owner: ownerId, isActive: true });
    if (!customer) throw new ApiError(400, 'Customer not found');
  }
  const totals = calculateSale({
    lines,
    discountType: input.discountType,
    discountValue: input.discountValue,
    taxRate: input.taxRate,
  });
  const amountPaid = paidAmount(input.paymentStatus, totals.total, input.amountPaid);

  try {
    const sale = await withTxn(async (session) => {
      if (input.idempotencyKey) {
        const existing = await findOne(Sale, { owner: ownerId, idempotencyKey: input.idempotencyKey }, session);
        if (existing) return existing;
      }
      const touched = [];
      try {
        for (const line of totals.items) {
          const updated = await Product.findOneAndUpdate(
            { _id: line.product, owner: ownerId, isActive: true, stockQty: { $gte: line.qty } },
            { $inc: { stockQty: -line.qty } },
            { returnDocument: 'after', ...opt(session) },
          );
          if (!updated) throw new ApiError(409, `Not enough stock for ${line.name}`, undefined, 'INSUFFICIENT_STOCK');
          touched.push({ id: updated._id, qty: line.qty, stockAfter: updated.stockQty, name: line.name, sku: line.sku, price: line.price, cost: line.cost, total: line.lineTotal });
        }
        const reference = await nextReference(ownerId, 'sale', input.invoicePrefix || 'INV', session);
        const created = await Sale.create([{
          owner: ownerId,
          reference,
          customer: input.customerId || undefined,
          subtotal: totals.subtotal,
          discountType: input.discountType || 'fixed',
          discountValue: input.discountValue || 0,
          discountAmount: totals.discount,
          taxRate: input.taxRate || 0,
          taxAmount: totals.tax,
          total: totals.total,
          amountPaid,
          paymentMethod: input.paymentMethod,
          paymentStatus: input.paymentStatus,
          status: 'completed',
          notes: input.notes || '',
          idempotencyKey: input.idempotencyKey || undefined,
          soldAt: new Date(),
          createdBy: actorId,
        }], opt(session));
        const saleDoc = created[0];
        await SaleItem.insertMany(touched.map((line) => ({
          owner: ownerId,
          sale: saleDoc._id,
          product: line.id,
          name: line.name,
          sku: line.sku,
          qty: line.qty,
          price: line.price,
          cost: line.cost,
          total: line.total,
        })), opt(session));
        await InventoryTransaction.insertMany(touched.map((line) => ({
          owner: ownerId,
          product: line.id,
          type: 'sale',
          quantityChange: -line.qty,
          stockAfter: line.stockAfter,
          reason: `Sale ${reference}`,
          referenceType: 'sale',
          referenceId: saleDoc._id,
          actor: actorId,
        })), opt(session));
        return saleDoc;
      } catch (err) {
        if (!session) {
          for (const line of touched) {
            await Product.updateOne({ _id: line.id, owner: ownerId }, { $inc: { stockQty: line.qty } });
          }
        }
        throw err;
      }
    });
    await notifyStock(ownerId, lines.map((line) => line.product));
    const owner = await User.findById(ownerId);
    if (owner?.preferences?.notifications?.sales !== false) {
      await Notification.create({
        owner: ownerId,
        type: 'sale',
        title: `Sale ${sale.reference} recorded`,
        body: `Total ${sale.total.toFixed(2)}`,
        link: `/sales/${sale.id}`,
      });
    }
    return { sale: await hydrateSale(sale), replayed: false };
  } catch (err) {
    if (err?.code === 11000 && input.idempotencyKey) {
      const existing = await Sale.findOne({ owner: ownerId, idempotencyKey: input.idempotencyKey });
      if (existing) return { sale: await hydrateSale(existing), replayed: true };
    }
    throw err;
  }
}

export async function cancelSale({ ownerId, actorId, saleId }) {
  const sale = await withTxn(async (session) => {
    const updated = await Sale.findOneAndUpdate(
      { _id: saleId, owner: ownerId, status: 'completed' },
      {
        status: 'cancelled',
        cancelledAt: new Date(),
        paymentStatus: 'refunded',
      },
      { returnDocument: 'after', ...opt(session) },
    );
    if (!updated) {
      const exists = await findOne(Sale, { _id: saleId, owner: ownerId }, session);
      if (!exists) throw new ApiError(404, 'Sale not found');
      throw new ApiError(409, 'This sale is already cancelled');
    }
    if (updated.amountPaid === 0) {
      updated.paymentStatus = 'unpaid';
      await updated.save(session ? { session } : undefined);
    }
    const itemQuery = SaleItem.find({ sale: updated._id, owner: ownerId });
    if (session) itemQuery.session(session);
    const items = await itemQuery;
    for (const item of items) {
      const product = await Product.findOneAndUpdate(
        { _id: item.product, owner: ownerId },
        { $inc: { stockQty: item.qty } },
        { returnDocument: 'after', ...opt(session) },
      );
      if (!product) throw new ApiError(409, 'A product on this sale no longer exists');
      await InventoryTransaction.create([{
        owner: ownerId,
        product: product._id,
        type: 'sale_cancel',
        quantityChange: item.qty,
        stockAfter: product.stockQty,
        reason: `Cancelled ${updated.reference}`,
        referenceType: 'sale',
        referenceId: updated._id,
        actor: actorId,
      }], opt(session));
    }
    return updated;
  });
  return hydrateSale(sale);
}

export async function adjustStock({ ownerId, actorId, productId, mode, quantity, reason }) {
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 0) throw new ApiError(400, 'Quantity must be a whole number of zero or more');
  if ((mode === 'increase' || mode === 'decrease') && qty < 1) {
    throw new ApiError(400, 'Enter a quantity of at least 1');
  }
  const product = await withTxn(async (session) => {
    const current = await findOne(Product, { _id: productId, owner: ownerId, isActive: true }, session);
    if (!current) throw new ApiError(404, 'Product not found');
    let filter = { _id: productId, owner: ownerId, isActive: true };
    let change = qty;
    if (mode === 'decrease') {
      filter = { ...filter, stockQty: { $gte: qty } };
      change = -qty;
    } else if (mode === 'set') {
      change = qty - current.stockQty;
      if (change < 0) filter = { ...filter, stockQty: { $gte: current.stockQty } };
    } else if (mode !== 'increase') {
      throw new ApiError(400, 'Choose increase, decrease, or set');
    }
    const updated = await Product.findOneAndUpdate(
      filter,
      mode === 'set' ? { $set: { stockQty: qty } } : { $inc: { stockQty: change } },
      { returnDocument: 'after', ...opt(session) },
    );
    if (!updated) throw new ApiError(409, 'That adjustment would make stock negative');
    if (change !== 0) {
      await InventoryTransaction.create([{
        owner: ownerId,
        product: updated._id,
        type: 'adjustment',
        quantityChange: change,
        stockAfter: updated.stockQty,
        reason: reason || 'Manual adjustment',
        referenceType: 'adjustment',
        actor: actorId,
      }], opt(session));
    }
    return updated;
  });
  await notifyStock(ownerId, [product._id]);
  return product;
}

async function loadPurchaseLines(ownerId, items) {
  const merged = new Map();
  for (const item of items) {
    const id = String(item.productId);
    const prev = merged.get(id);
    if (prev) {
      prev.qty += Number(item.qty);
    } else {
      merged.set(id, { productId: id, qty: Number(item.qty), cost: item.cost });
    }
  }
  const products = await Product.find({ _id: { $in: [...merged.keys()] }, owner: ownerId, isActive: true });
  const byId = new Map(products.map((product) => [String(product._id), product]));
  const lines = [];
  for (const item of merged.values()) {
    const product = byId.get(item.productId);
    if (!product) throw new ApiError(400, 'One or more products are unavailable');
    const cost = item.cost == null ? product.purchasePrice : Number(item.cost);
    if (!Number.isFinite(cost) || cost < 0) throw new ApiError(400, 'Enter a valid unit cost');
    lines.push({
      product: product._id,
      name: product.name,
      sku: product.sku,
      qty: item.qty,
      cost,
      total: fromCents(item.qty * toCents(cost)),
    });
  }
  const subtotal = fromCents(lines.reduce((sum, line) => sum + toCents(line.total), 0));
  return { lines, subtotal };
}

export async function receivePurchase({ ownerId, actorId, purchaseId }) {
  return withTxn(async (session) => {
    const purchase = await Purchase.findOneAndUpdate(
      { _id: purchaseId, owner: ownerId, status: 'ordered' },
      { status: 'received', receivedAt: new Date() },
      { returnDocument: 'after', ...opt(session) },
    );
    if (!purchase) {
      const exists = await findOne(Purchase, { _id: purchaseId, owner: ownerId }, session);
      if (!exists) throw new ApiError(404, 'Purchase not found');
      throw new ApiError(409, 'This purchase has already been received');
    }
    const itemQuery = PurchaseItem.find({ purchase: purchase._id, owner: ownerId });
    if (session) itemQuery.session(session);
    const items = await itemQuery;
    try {
      for (const item of items) {
        const product = await Product.findOneAndUpdate(
          { _id: item.product, owner: ownerId },
          { $inc: { stockQty: item.qty } },
          { returnDocument: 'after', ...opt(session) },
        );
        if (!product) throw new ApiError(409, `Product ${item.name} is no longer available`);
        await InventoryTransaction.create([{
          owner: ownerId,
          product: product._id,
          type: 'purchase',
          quantityChange: item.qty,
          stockAfter: product.stockQty,
          reason: `Received ${purchase.reference}`,
          referenceType: 'purchase',
          referenceId: purchase._id,
          actor: actorId,
        }], opt(session));
      }
    } catch (err) {
      if (!session) {
        await Purchase.updateOne({ _id: purchase._id, owner: ownerId }, { status: 'ordered', receivedAt: null });
      }
      throw err;
    }
    return purchase;
  });
}

export async function createPurchase({ ownerId, actorId, input }) {
  if (input.idempotencyKey) {
    const existing = await Purchase.findOne({ owner: ownerId, idempotencyKey: input.idempotencyKey });
    if (existing) return { purchase: await hydratePurchase(existing), replayed: true };
  }
  const supplier = await Supplier.findOne({ _id: input.supplierId, owner: ownerId, isActive: true });
  if (!supplier) throw new ApiError(400, 'Supplier not found');
  const { lines, subtotal } = await loadPurchaseLines(ownerId, input.items);
  try {
    const purchase = await withTxn(async (session) => {
      const reference = await nextReference(ownerId, 'purchase', 'PO', session);
      const created = await Purchase.create([{
        owner: ownerId,
        reference,
        supplier: supplier._id,
        subtotal,
        total: subtotal,
        status: 'ordered',
        notes: input.notes || '',
        idempotencyKey: input.idempotencyKey || undefined,
        orderedAt: new Date(),
        createdBy: actorId,
      }], opt(session));
      const doc = created[0];
      await PurchaseItem.insertMany(lines.map((line) => ({
        owner: ownerId,
        purchase: doc._id,
        ...line,
      })), opt(session));
      return doc;
    });
    if (input.receiveNow) {
      await receivePurchase({ ownerId, actorId, purchaseId: purchase._id });
    }
    return { purchase: await hydratePurchase(purchase._id), replayed: false };
  } catch (err) {
    if (err?.code === 11000 && input.idempotencyKey) {
      const existing = await Purchase.findOne({ owner: ownerId, idempotencyKey: input.idempotencyKey });
      if (existing) return { purchase: await hydratePurchase(existing), replayed: true };
    }
    throw err;
  }
}

export async function hydratePurchase(purchaseOrId) {
  const id = purchaseOrId._id || purchaseOrId;
  const doc = await Purchase.findById(id).populate('supplier', 'name company email phone').lean();
  if (!doc) throw new ApiError(404, 'Purchase not found');
  const items = await PurchaseItem.find({ purchase: doc._id, owner: doc.owner }).lean();
  return {
    id: doc._id,
    reference: doc.reference,
    supplier: doc.supplier
      ? { id: doc.supplier._id, name: doc.supplier.name, company: doc.supplier.company, email: doc.supplier.email, phone: doc.supplier.phone }
      : null,
    items: items.map((item) => ({
      id: item._id,
      productId: item.product,
      name: item.name,
      sku: item.sku,
      qty: item.qty,
      cost: item.cost,
      total: item.total,
    })),
    subtotal: doc.subtotal,
    total: doc.total,
    status: doc.status,
    notes: doc.notes,
    orderedAt: doc.orderedAt,
    receivedAt: doc.receivedAt,
    createdAt: doc.createdAt,
  };
}

export async function recordOpeningStock({ ownerId, actorId, product, quantity, type = 'opening', reason }) {
  if (!quantity) return;
  await InventoryTransaction.create({
    owner: ownerId,
    product: product._id,
    type,
    quantityChange: quantity,
    stockAfter: product.stockQty,
    reason: reason || 'Opening stock',
    actor: actorId,
  });
}

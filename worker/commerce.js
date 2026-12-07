import { HttpError, calculateSale, dollars, id, isStockFailure, now, toCents } from './lib.js';

const assertChange = 'INSERT INTO batch_guard (ok) SELECT CASE WHEN changes() = 1 THEN 1 ELSE 0 END';

async function nextSeq(db, ownerId, key) {
  const row = await db.prepare(`
    INSERT INTO counters (owner_id, key, seq) VALUES (?, ?, 1)
    ON CONFLICT(owner_id, key) DO UPDATE SET seq = seq + 1
    RETURNING seq
  `).bind(ownerId, key).first();
  return row.seq;
}

function mergeItems(items) {
  const map = new Map();
  for (const item of items || []) {
    const productId = String(item.productId || '');
    const qty = Number(item.qty);
    if (!productId) throw new HttpError(400, 'Each line needs a product');
    map.set(productId, (map.get(productId) || 0) + qty);
  }
  return [...map.entries()].map(([productId, qty]) => ({ productId, qty }));
}

async function loadOwnedProducts(db, ownerId, productIds) {
  if (!productIds.length) return [];
  const marks = productIds.map(() => '?').join(',');
  const rows = await db.prepare(
    `SELECT * FROM products WHERE owner_id = ? AND is_active = 1 AND id IN (${marks})`,
  ).bind(ownerId, ...productIds).all();
  return rows.results;
}

export async function hydrateSale(db, ownerId, saleId) {
  const sale = await db.prepare(`
    SELECT s.*, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id AND c.owner_id = s.owner_id
    WHERE s.id = ? AND s.owner_id = ?
  `).bind(saleId, ownerId).first();
  if (!sale) throw new HttpError(404, 'Sale not found');
  const items = await db.prepare(
    'SELECT * FROM sale_items WHERE sale_id = ? AND owner_id = ? ORDER BY created_at',
  ).bind(saleId, ownerId).all();
  return {
    id: sale.id,
    reference: sale.reference,
    customer: sale.customer_id ? {
      id: sale.customer_id,
      name: sale.customer_name,
      email: sale.customer_email,
      phone: sale.customer_phone,
    } : null,
    items: items.results.map((item) => ({
      id: item.id,
      productId: item.product_id,
      name: item.name,
      sku: item.sku,
      qty: item.qty,
      price: dollars(item.price_cents),
      cost: dollars(item.cost_cents),
      total: dollars(item.total_cents),
    })),
    subtotal: dollars(sale.subtotal_cents),
    discountType: sale.discount_type,
    discountValue: sale.discount_value,
    discountAmount: dollars(sale.discount_cents),
    taxRate: sale.tax_rate,
    taxAmount: dollars(sale.tax_cents),
    total: dollars(sale.total_cents),
    amountPaid: dollars(sale.amount_paid_cents),
    paymentMethod: sale.payment_method,
    paymentStatus: sale.payment_status,
    status: sale.status,
    notes: sale.notes,
    soldAt: sale.sold_at,
    cancelledAt: sale.cancelled_at,
    createdAt: sale.created_at,
  };
}

function paidCents(status, total, amountPaid) {
  if (status === 'paid') return total;
  if (status === 'unpaid') return 0;
  const paid = toCents(amountPaid ?? 0);
  if (!(paid > 0) || paid >= total) throw new HttpError(400, 'Partial payment must be greater than zero and less than the total');
  return paid;
}

export async function createSale(env, user, input) {
  const db = env.DB;
  if (input.idempotencyKey) {
    const existing = await db.prepare(
      'SELECT id FROM sales WHERE owner_id = ? AND idempotency_key = ?',
    ).bind(user.id, input.idempotencyKey).first();
    if (existing) return { sale: await hydrateSale(db, user.id, existing.id), replayed: true };
  }
  const merged = mergeItems(input.items);
  const products = await loadOwnedProducts(db, user.id, merged.map((item) => item.productId));
  const byId = new Map(products.map((product) => [product.id, product]));
  const lines = merged.map((item) => {
    const product = byId.get(item.productId);
    if (!product) throw new HttpError(400, 'One or more products are unavailable');
    return {
      productId: product.id,
      name: product.name,
      sku: product.sku,
      qty: item.qty,
      priceCents: product.selling_price_cents,
      costCents: product.purchase_price_cents,
    };
  });
  if (input.customerId) {
    const customer = await db.prepare(
      'SELECT id FROM customers WHERE id = ? AND owner_id = ? AND is_active = 1',
    ).bind(input.customerId, user.id).first();
    if (!customer) throw new HttpError(400, 'Customer not found');
  }
  const totals = calculateSale({
    lines,
    discountType: input.discountType || 'fixed',
    discountValue: input.discountValue || 0,
    taxRate: input.taxRate || 0,
  });
  const amountPaid = paidCents(input.paymentStatus, totals.total, input.amountPaid);
  const saleId = id();
  const stamp = now();
  const seq = await nextSeq(db, user.id, 'sale');
  const reference = `${user.invoice_prefix || 'INV'}-${new Date().getUTCFullYear()}-${String(seq).padStart(5, '0')}`;
  const statements = [
    db.prepare(`
      INSERT INTO sales (
        id, owner_id, reference, customer_id, subtotal_cents, discount_type, discount_value, discount_cents,
        tax_rate, tax_cents, total_cents, amount_paid_cents, payment_method, payment_status, status, notes,
        idempotency_key, sold_at, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?)
    `).bind(
      saleId, user.id, reference, input.customerId || null, totals.subtotal, input.discountType || 'fixed',
      Number(input.discountValue || 0), totals.discount, Number(input.taxRate || 0), totals.tax, totals.total,
      amountPaid, input.paymentMethod, input.paymentStatus, input.notes || '', input.idempotencyKey || null,
      stamp, user.id, stamp, stamp,
    ),
  ];
  for (const line of totals.items) {
    const itemId = id();
    const moveId = id();
    statements.push(db.prepare(`
      UPDATE products SET stock_qty = stock_qty - ?, updated_at = ?
      WHERE id = ? AND owner_id = ? AND is_active = 1 AND stock_qty >= ?
    `).bind(line.qty, stamp, line.productId, user.id, line.qty));
    statements.push(db.prepare(assertChange));
    statements.push(db.prepare(`
      INSERT INTO sale_items (id, owner_id, sale_id, product_id, name, sku, qty, price_cents, cost_cents, total_cents, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(itemId, user.id, saleId, line.productId, line.name, line.sku, line.qty, line.priceCents, line.costCents, line.lineTotal, stamp));
    statements.push(db.prepare(`
      INSERT INTO inventory_transactions (
        id, owner_id, product_id, type, quantity_change, stock_after, reason, reference_type, reference_id, actor_id, created_at
      )
      SELECT ?, ?, id, 'sale', ?, stock_qty, ?, 'sale', ?, ?, ?
      FROM products WHERE id = ? AND owner_id = ?
    `).bind(moveId, user.id, -line.qty, `Sale ${reference}`, saleId, user.id, stamp, line.productId, user.id));
  }
  if (user.notify_sales) {
    statements.push(db.prepare(`
      INSERT INTO notifications (id, owner_id, type, title, body, link, created_at)
      VALUES (?, ?, 'sale', ?, ?, ?, ?)
    `).bind(id(), user.id, `Sale ${reference} recorded`, `Total ${dollars(totals.total).toFixed(2)}`, `/sales/${saleId}`, stamp));
  }
  try {
    await db.batch(statements);
  } catch (err) {
    if (String(err.message || err).includes('UNIQUE') && input.idempotencyKey) {
      const existing = await db.prepare(
        'SELECT id FROM sales WHERE owner_id = ? AND idempotency_key = ?',
      ).bind(user.id, input.idempotencyKey).first();
      if (existing) return { sale: await hydrateSale(db, user.id, existing.id), replayed: true };
    }
    if (isStockFailure(err)) throw new HttpError(409, 'Not enough stock for one or more products', { code: 'INSUFFICIENT_STOCK' });
    throw err;
  }
  if (user.notify_low_stock) {
    try {
      for (const line of totals.items) {
        const product = await db.prepare('SELECT * FROM products WHERE id = ? AND owner_id = ?').bind(line.productId, user.id).first();
        if (!product || product.stock_qty > product.min_stock) continue;
        const type = product.stock_qty <= 0 ? 'out_of_stock' : 'low_stock';
        const existing = await db.prepare(
          'SELECT id FROM notifications WHERE owner_id = ? AND type = ? AND read = 0 AND meta = ?',
        ).bind(user.id, type, product.id).first();
        if (existing) continue;
        const title = type === 'out_of_stock' ? `${product.name} is out of stock` : `${product.name} is low on stock`;
        await db.prepare(
          'INSERT INTO notifications (id, owner_id, type, title, body, link, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(id(), user.id, type, title, `On hand: ${product.stock_qty}. Minimum: ${product.min_stock}.`, `/inventory`, product.id, now()).run();
      }
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'low_stock_notice_failed', error: err.message }));
    }
  }
  return { sale: await hydrateSale(db, user.id, saleId), replayed: false };
}

export async function cancelSale(env, user, saleId) {
  const db = env.DB;
  const sale = await db.prepare('SELECT * FROM sales WHERE id = ? AND owner_id = ?').bind(saleId, user.id).first();
  if (!sale) throw new HttpError(404, 'Sale not found');
  if (sale.status === 'cancelled') throw new HttpError(409, 'This sale is already cancelled');
  const items = await db.prepare('SELECT * FROM sale_items WHERE sale_id = ? AND owner_id = ?').bind(saleId, user.id).all();
  const stamp = now();
  const statements = [
    db.prepare(`
      UPDATE sales
      SET status = 'cancelled', cancelled_at = ?, updated_at = ?,
          payment_status = CASE WHEN amount_paid_cents > 0 THEN 'refunded' ELSE 'unpaid' END
      WHERE id = ? AND owner_id = ? AND status = 'completed'
    `).bind(stamp, stamp, saleId, user.id),
    db.prepare(assertChange),
  ];
  for (const item of items.results) {
    statements.push(db.prepare(
      'UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ? AND owner_id = ?',
    ).bind(item.qty, stamp, item.product_id, user.id));
    statements.push(db.prepare(assertChange));
    statements.push(db.prepare(`
      INSERT INTO inventory_transactions (
        id, owner_id, product_id, type, quantity_change, stock_after, reason, reference_type, reference_id, actor_id, created_at
      )
      SELECT ?, ?, id, 'sale_cancel', ?, stock_qty, ?, 'sale', ?, ?, ?
      FROM products WHERE id = ? AND owner_id = ?
    `).bind(id(), user.id, item.qty, `Cancelled ${sale.reference}`, saleId, user.id, stamp, item.product_id, user.id));
  }
  try {
    await db.batch(statements);
  } catch (err) {
    if (isStockFailure(err)) throw new HttpError(409, 'This sale is already cancelled');
    throw err;
  }
  return hydrateSale(db, user.id, saleId);
}

export async function hydratePurchase(db, ownerId, purchaseId) {
  const purchase = await db.prepare(`
    SELECT p.*, s.name AS supplier_name, s.company AS supplier_company, s.email AS supplier_email, s.phone AS supplier_phone
    FROM purchases p
    JOIN suppliers s ON s.id = p.supplier_id AND s.owner_id = p.owner_id
    WHERE p.id = ? AND p.owner_id = ?
  `).bind(purchaseId, ownerId).first();
  if (!purchase) throw new HttpError(404, 'Purchase not found');
  const items = await db.prepare(
    'SELECT * FROM purchase_items WHERE purchase_id = ? AND owner_id = ?',
  ).bind(purchaseId, ownerId).all();
  return {
    id: purchase.id,
    reference: purchase.reference,
    supplier: {
      id: purchase.supplier_id,
      name: purchase.supplier_name,
      company: purchase.supplier_company,
      email: purchase.supplier_email,
      phone: purchase.supplier_phone,
    },
    items: items.results.map((item) => ({
      id: item.id,
      productId: item.product_id,
      name: item.name,
      sku: item.sku,
      qty: item.qty,
      cost: dollars(item.cost_cents),
      total: dollars(item.total_cents),
    })),
    subtotal: dollars(purchase.subtotal_cents),
    total: dollars(purchase.total_cents),
    status: purchase.status,
    notes: purchase.notes,
    orderedAt: purchase.ordered_at,
    receivedAt: purchase.received_at,
    createdAt: purchase.created_at,
  };
}

async function purchaseLines(db, ownerId, items) {
  const merged = new Map();
  for (const item of items || []) {
    const productId = String(item.productId || '');
    const qty = Number(item.qty);
    if (!productId || !Number.isInteger(qty) || qty < 1) throw new HttpError(400, 'Each purchase line needs a product and quantity');
    const prev = merged.get(productId);
    if (prev) prev.qty += qty;
    else merged.set(productId, { productId, qty, cost: item.cost });
  }
  const products = await loadOwnedProducts(db, ownerId, [...merged.keys()]);
  const byId = new Map(products.map((product) => [product.id, product]));
  const lines = [];
  for (const item of merged.values()) {
    const product = byId.get(item.productId);
    if (!product) throw new HttpError(400, 'One or more products are unavailable');
    const costCents = item.cost == null || item.cost === '' ? product.purchase_price_cents : toCents(item.cost);
    if (costCents < 0) throw new HttpError(400, 'Enter a valid unit cost');
    lines.push({
      productId: product.id,
      name: product.name,
      sku: product.sku,
      qty: item.qty,
      costCents,
      total: item.qty * costCents,
    });
  }
  return { lines, subtotal: lines.reduce((sum, line) => sum + line.total, 0) };
}

function receiveStatements(db, ownerId, purchaseId, reference, lines, stamp) {
  const statements = [
    db.prepare(`
      UPDATE purchases SET status = 'received', received_at = ?, updated_at = ?
      WHERE id = ? AND owner_id = ? AND status = 'ordered'
    `).bind(stamp, stamp, purchaseId, ownerId),
    db.prepare(assertChange),
  ];
  for (const line of lines) {
    statements.push(db.prepare(
      'UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ? AND owner_id = ?',
    ).bind(line.qty, stamp, line.productId || line.product_id, ownerId));
    statements.push(db.prepare(assertChange));
    statements.push(db.prepare(`
      INSERT INTO inventory_transactions (
        id, owner_id, product_id, type, quantity_change, stock_after, reason, reference_type, reference_id, actor_id, created_at
      )
      SELECT ?, ?, id, 'purchase', ?, stock_qty, ?, 'purchase', ?, ?, ?
      FROM products WHERE id = ? AND owner_id = ?
    `).bind(
      id(), ownerId, line.qty, `Received ${reference}`, purchaseId, ownerId, stamp,
      line.productId || line.product_id, ownerId,
    ));
  }
  return statements;
}

export async function createPurchase(env, user, input) {
  const db = env.DB;
  if (input.idempotencyKey) {
    const existing = await db.prepare(
      'SELECT id FROM purchases WHERE owner_id = ? AND idempotency_key = ?',
    ).bind(user.id, input.idempotencyKey).first();
    if (existing) return { purchase: await hydratePurchase(db, user.id, existing.id), replayed: true };
  }
  const supplier = await db.prepare(
    'SELECT id FROM suppliers WHERE id = ? AND owner_id = ? AND is_active = 1',
  ).bind(input.supplierId, user.id).first();
  if (!supplier) throw new HttpError(400, 'Supplier not found');
  const { lines, subtotal } = await purchaseLines(db, user.id, input.items);
  const purchaseId = id();
  const stamp = now();
  const seq = await nextSeq(db, user.id, 'purchase');
  const reference = `PO-${new Date().getUTCFullYear()}-${String(seq).padStart(5, '0')}`;
  const statements = [
    db.prepare(`
      INSERT INTO purchases (
        id, owner_id, reference, supplier_id, subtotal_cents, total_cents, status, notes, idempotency_key,
        ordered_at, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'ordered', ?, ?, ?, ?, ?, ?)
    `).bind(purchaseId, user.id, reference, supplier.id, subtotal, subtotal, input.notes || '', input.idempotencyKey || null, stamp, user.id, stamp, stamp),
  ];
  for (const line of lines) {
    statements.push(db.prepare(`
      INSERT INTO purchase_items (id, owner_id, purchase_id, product_id, name, sku, qty, cost_cents, total_cents, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(id(), user.id, purchaseId, line.productId, line.name, line.sku, line.qty, line.costCents, line.total, stamp));
  }
  if (input.receiveNow) statements.push(...receiveStatements(db, user.id, purchaseId, reference, lines, stamp));
  try {
    await db.batch(statements);
  } catch (err) {
    if (String(err.message || err).includes('UNIQUE') && input.idempotencyKey) {
      const existing = await db.prepare(
        'SELECT id FROM purchases WHERE owner_id = ? AND idempotency_key = ?',
      ).bind(user.id, input.idempotencyKey).first();
      if (existing) return { purchase: await hydratePurchase(db, user.id, existing.id), replayed: true };
    }
    if (isStockFailure(err)) throw new HttpError(409, 'This purchase has already been received');
    throw err;
  }
  return { purchase: await hydratePurchase(db, user.id, purchaseId), replayed: false };
}

export async function receivePurchase(env, user, purchaseId) {
  const db = env.DB;
  const purchase = await db.prepare('SELECT * FROM purchases WHERE id = ? AND owner_id = ?').bind(purchaseId, user.id).first();
  if (!purchase) throw new HttpError(404, 'Purchase not found');
  if (purchase.status !== 'ordered') throw new HttpError(409, 'This purchase has already been received');
  const items = await db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ? AND owner_id = ?').bind(purchaseId, user.id).all();
  try {
    await db.batch(receiveStatements(db, user.id, purchaseId, purchase.reference, items.results, now()));
  } catch (err) {
    if (isStockFailure(err)) throw new HttpError(409, 'This purchase has already been received');
    throw err;
  }
  return hydratePurchase(db, user.id, purchaseId);
}

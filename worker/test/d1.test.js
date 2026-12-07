import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

async function call(path, { method = 'GET', body, cookie, headers = {} } = {}) {
  const response = await exports.default.fetch(new Request(`https://aurion.test${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-aurion-request': '1',
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  const text = await response.text();
  let json = text;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (err) {
    console.error(JSON.stringify({ level: 'warn', msg: 'non_json_response', error: err.message }));
  }
  const setCookie = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  return { status: response.status, json, cookie: setCookie.map((entry) => entry.split(';')[0]).join('; ') };
}

async function register(email = `owner.${crypto.randomUUID()}@example.com`) {
  const response = await call('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Ava Quinn',
      email,
      phone: '+14155550130',
      password: 'Owner@12345',
      confirmPassword: 'Owner@12345',
    },
  });
  return { ...response, email };
}

async function createProduct(cookie, stockQty = 10) {
  return call('/api/products', {
    method: 'POST',
    cookie,
    body: {
      name: 'Ceramic Mug',
      sku: `MUG-${crypto.randomUUID().slice(0, 8)}`,
      purchasePrice: 4,
      sellingPrice: 12,
      stockQty,
      minStock: 1,
    },
  });
}

describe('d1 worker', () => {
  it('rolls a failed stock assert back with the rest of the batch', async () => {
    await env.DB.prepare("INSERT INTO users (id, name, email, role, created_at, updated_at) VALUES ('u1', 'A', 'a@b.co', 'owner', 't', 't')").run();
    await env.DB.prepare("INSERT INTO products (id, owner_id, name, sku, purchase_price_cents, selling_price_cents, stock_qty, min_stock, created_at, updated_at) VALUES ('p1', 'u1', 'Mug', 'SKU', 100, 200, 1, 0, 't', 't')").run();
    await expect(env.DB.batch([
      env.DB.prepare('UPDATE products SET stock_qty = stock_qty - 5 WHERE id = ? AND owner_id = ? AND stock_qty >= 5').bind('p1', 'u1'),
      env.DB.prepare('INSERT INTO batch_guard (ok) SELECT CASE WHEN changes() = 1 THEN 1 ELSE 0 END'),
      env.DB.prepare("INSERT INTO categories (id, owner_id, name, created_at, updated_at) VALUES ('c-should-rollback', 'u1', 'Nope', 't', 't')"),
    ])).rejects.toThrow(/CHECK constraint/);
    const product = await env.DB.prepare('SELECT stock_qty FROM products WHERE id = ?').bind('p1').first();
    const category = await env.DB.prepare("SELECT id FROM categories WHERE id = 'c-should-rollback'").first();
    expect(product.stock_qty).toBe(1);
    expect(category).toBeNull();
  });

  it('boots and reports optional integrations as not configured', async () => {
    const health = await call('/api/health');
    expect(health.status).toBe(200);
    expect(health.json.data.database).toBe('connected');
    const config = await call('/api/auth/config');
    expect(config.json.data.googleEnabled).toBe(false);
    const google = await call('/api/auth/google', { headers: { accept: 'application/json' } });
    expect(google.status).toBe(503);
    expect(google.json.message).toMatch(/not configured/i);
    const reset = await call('/api/auth/forgot-password', { method: 'POST', body: { email: 'nobody@example.com' } });
    expect(reset.status).toBe(503);
    expect(reset.json.message).toMatch(/not configured/i);
  });

  it('prevents oversell, restores stock on cancel, and does not double-deduct', async () => {
    const owner = await register();
    expect(owner.status).toBe(201);
    const product = await createProduct(owner.cookie, 1);
    expect(product.status).toBe(201);
    const productId = product.json.data.id;
    const saleBody = (key) => ({
      items: [{ productId, qty: 1 }],
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      idempotencyKey: key,
    });
    const [first, second] = await Promise.all([
      call('/api/sales', { method: 'POST', cookie: owner.cookie, body: saleBody('race-a-12345678') }),
      call('/api/sales', { method: 'POST', cookie: owner.cookie, body: saleBody('race-b-12345678') }),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 409]);
    const after = await call(`/api/products/${productId}`, { cookie: owner.cookie });
    expect(after.json.data.stockQty).toBe(0);
    const winner = [first, second].find((response) => response.status === 201);
    const replay = await call('/api/sales', { method: 'POST', cookie: owner.cookie, body: saleBody(winner.json.replayed ? 'race-a-12345678' : (first.status === 201 ? 'race-a-12345678' : 'race-b-12345678')) });
    expect(replay.status).toBe(200);
    expect(replay.json.replayed).toBe(true);
    expect((await call(`/api/products/${productId}`, { cookie: owner.cookie })).json.data.stockQty).toBe(0);
    const cancelled = await call(`/api/sales/${winner.json.data.id}/cancel`, { method: 'POST', cookie: owner.cookie });
    expect(cancelled.status).toBe(200);
    expect((await call(`/api/products/${productId}`, { cookie: owner.cookie })).json.data.stockQty).toBe(1);
    const again = await call(`/api/sales/${winner.json.data.id}/cancel`, { method: 'POST', cookie: owner.cookie });
    expect(again.status).toBe(409);
    expect((await call(`/api/products/${productId}`, { cookie: owner.cookie })).json.data.stockQty).toBe(1);
  });

  it('receives a purchase once', async () => {
    const owner = await register();
    const product = await createProduct(owner.cookie, 2);
    const supplier = await call('/api/suppliers', { method: 'POST', cookie: owner.cookie, body: { name: 'Harbor Goods' } });
    const purchase = await call('/api/purchases', {
      method: 'POST',
      cookie: owner.cookie,
      body: { supplierId: supplier.json.data.id, items: [{ productId: product.json.data.id, qty: 4, cost: 3 }], receiveNow: false },
    });
    expect(purchase.status).toBe(201);
    expect((await call(`/api/products/${product.json.data.id}`, { cookie: owner.cookie })).json.data.stockQty).toBe(2);
    const received = await call(`/api/purchases/${purchase.json.data.id}/receive`, { method: 'POST', cookie: owner.cookie });
    expect(received.status).toBe(200);
    expect((await call(`/api/products/${product.json.data.id}`, { cookie: owner.cookie })).json.data.stockQty).toBe(6);
    const twice = await call(`/api/purchases/${purchase.json.data.id}/receive`, { method: 'POST', cookie: owner.cookie });
    expect(twice.status).toBe(409);
    expect((await call(`/api/products/${product.json.data.id}`, { cookie: owner.cookie })).json.data.stockQty).toBe(6);
  });

  it('hides one business from another and blocks admin APIs', async () => {
    const first = await register();
    const product = await createProduct(first.cookie, 3);
    const second = await register();
    expect((await call(`/api/products/${product.json.data.id}`, { cookie: second.cookie })).status).toBe(404);
    expect((await call('/api/products', { cookie: second.cookie })).json.data).toHaveLength(0);
    expect((await call('/api/admin/stats', { cookie: first.cookie })).status).toBe(403);
    const image = await exports.default.fetch('https://aurion.test/api/products/' + product.json.data.id + '/image', {
      method: 'POST',
      headers: { 'x-aurion-request': '1', cookie: first.cookie },
    });
    expect(image.status).toBe(503);
    expect((await image.json()).message).toMatch(/not configured/i);
    const setup = await call('/api/setup', {
      method: 'POST',
      headers: { 'x-setup-token': 'setup-test-token' },
      body: { name: 'Platform Admin', email: 'admin@aurion.test', password: 'Admin@12345' },
    });
    expect(setup.status).toBe(201);
    expect((await call('/api/setup', {
      method: 'POST',
      headers: { 'x-setup-token': 'setup-test-token' },
      body: { name: 'Other', email: 'other-admin@aurion.test', password: 'Admin@12345' },
    })).status).toBe(409);
    const admin = await call('/api/admin/login', {
      method: 'POST',
      body: { email: 'admin@aurion.test', password: 'Admin@12345', rememberMe: true },
    });
    expect(admin.status).toBe(200);
    expect((await call('/api/admin/users', { cookie: admin.cookie })).status).toBe(200);
    expect((await call('/api/admin/users', { cookie: first.cookie })).status).toBe(403);
  });
});

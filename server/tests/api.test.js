import bcrypt from 'bcrypt';
import nodemailer from 'nodemailer';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { setMailTransport, takeLastMail } from '../src/mailer.js';
import { User } from '../src/models.js';
import { setGoogleVerifier } from '../src/routes/auth.js';
import { setImageUploader } from '../src/uploads.js';
import { createProduct, hdr, registerOwner } from './helpers.js';

const app = createApp();

afterEach(() => {
  setMailTransport(null);
  setGoogleVerifier(null);
  setImageUploader(null);
});

describe('auth', () => {
  it('registers, logs in, remembers, and logs out', async () => {
    const { agent, res, email, password } = await registerOwner(app);
    expect(res.status).toBe(201);
    expect(res.body.data.email).toBe(email);
    expect(res.headers['set-cookie'].join(';')).toMatch(/aurion_access/);

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.name).toBe('Ava Quinn');

    const loggedOut = await agent.post('/api/auth/logout').set(hdr);
    expect(loggedOut.status).toBe(200);
    expect((await agent.get('/api/auth/me')).status).toBe(401);

    const again = await request.agent(app).post('/api/auth/login').set(hdr).send({
      email, password, rememberMe: true,
    });
    expect(again.status).toBe(200);
    expect(again.headers['set-cookie'].join(';')).toMatch(/Max-Age/i);
    expect((await request.agent(app).post('/api/auth/login').set(hdr).send({ email, password: 'nope' })).status).toBe(401);
  });

  it('rejects duplicate emails, bad passwords, and missing CSRF header', async () => {
    const { email } = await registerOwner(app);
    const dup = await registerOwner(app, { email });
    expect(dup.res.status).toBe(409);
    const weak = await request(app).post('/api/auth/register').set(hdr).send({
      name: 'Bo', email: 'bo@example.com', phone: '1234567', password: 'short', confirmPassword: 'short',
    });
    expect(weak.status).toBe(400);
    const bare = await request(app).post('/api/auth/login').send({ email, password: 'Owner@12345' });
    expect(bare.status).toBe(403);
  });

  it('resets a password with nodemailer json transport and does not enumerate emails', async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true });
    setMailTransport(transport);
    const { email } = await registerOwner(app);
    const unknown = await request(app).post('/api/auth/forgot-password').set(hdr).send({ email: 'missing@example.com' });
    const known = await request(app).post('/api/auth/forgot-password').set(hdr).send({ email });
    expect(unknown.status).toBe(200);
    expect(known.body.message).toBe(unknown.body.message);
    const mail = takeLastMail();
    const blob = JSON.stringify(mail);
    const token = blob.match(/token=([a-f0-9]{64})/)?.[1];
    expect(token).toBeTruthy();
    const reset = await request(app).post('/api/auth/reset-password').set(hdr).send({
      token, password: 'Changed@123', confirmPassword: 'Changed@123',
    });
    expect(reset.status).toBe(200);
    const reused = await request(app).post('/api/auth/reset-password').set(hdr).send({
      token, password: 'Changed@123', confirmPassword: 'Changed@123',
    });
    expect(reused.status).toBe(400);
    const login = await request(app).post('/api/auth/login').set(hdr).send({ email, password: 'Changed@123' });
    expect(login.status).toBe(200);
  });

  it('creates and links Google users from a verified profile', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
    setGoogleVerifier(async () => ({ sub: 'google-sub-1', email: 'gia@example.com', name: 'Gia Stone' }));
    const agent = request.agent(app);
    const start = await agent.get('/api/auth/google');
    expect(start.status).toBe(302);
    const state = new URL(start.headers.location).searchParams.get('state');
    const callback = await agent.get(`/api/auth/google/callback?code=fake&state=${state}`);
    expect(callback.status).toBe(302);
    expect(callback.headers.location).toContain('/auth/callback');
    const me = await agent.get('/api/auth/me');
    expect(me.body.data.email).toBe('gia@example.com');
    expect(me.body.data.authProvider).toBe('google');

    const { agent: ownerAgent, email } = await registerOwner(app);
    expect(ownerAgent).toBeTruthy();
    setGoogleVerifier(async () => ({ sub: 'google-sub-2', email, name: 'Ava Quinn' }));
    const linker = request.agent(app);
    const start2 = await linker.get('/api/auth/google');
    const state2 = new URL(start2.headers.location).searchParams.get('state');
    const linked = await linker.get(`/api/auth/google/callback?code=fake&state=${state2}`);
    expect(linked.status).toBe(302);
    const linkedMe = await linker.get('/api/auth/me');
    expect(linkedMe.body.data.authProvider).toBe('both');
    expect(linkedMe.body.data.email).toBe(email);
  });
});

describe('admin', () => {
  it('lets an admin in and blocks a normal user from admin APIs', async () => {
    const password = 'Admin@12345';
    await User.create({
      name: 'Platform Admin',
      email: 'admin@aurion.test',
      phone: '+14155550199',
      passwordHash: await bcrypt.hash(password, 12),
      role: 'admin',
      status: 'active',
      authProvider: 'password',
    });
    const admin = request.agent(app);
    const login = await admin.post('/api/admin/login').set(hdr).send({
      email: 'admin@aurion.test', password, rememberMe: true,
    });
    expect(login.status).toBe(200);
    expect(login.body.data.role).toBe('admin');
    const stats = await admin.get('/api/admin/stats');
    expect(stats.status).toBe(200);
    expect(stats.body.data.registeredUsers).toBeGreaterThanOrEqual(0);
    const monitor = await admin.get('/api/admin/monitoring');
    expect(monitor.body.data.database.status).toBe('connected');

    const { agent } = await registerOwner(app);
    expect((await agent.get('/api/admin/stats')).status).toBe(403);
    expect((await agent.get('/api/admin/users')).status).toBe(403);
    expect((await agent.post('/api/admin/login').set(hdr).send({
      email: 'admin@aurion.test', password: 'nope',
    })).status).toBe(401);
    const users = await admin.get('/api/admin/users');
    const owner = users.body.data.find((user) => user.role === 'owner');
    const suspended = await admin.patch(`/api/admin/users/${owner.id}`).set(hdr).send({ status: 'suspended' });
    expect(suspended.status).toBe(200);
    expect(suspended.body.data.status).toBe('suspended');
  });
});

describe('inventory and sales', () => {
  it('creates, updates, adjusts, imports, and isolates products', async () => {
    const { agent } = await registerOwner(app);
    const created = await createProduct(agent, { sku: 'MUG-1', stockQty: 8, minStock: 3 });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    const updated = await agent.put(`/api/products/${id}`).set(hdr).send({
      name: 'Ceramic Mug Large',
      sku: 'MUG-1',
      purchasePrice: 5,
      sellingPrice: 14,
      minStock: 3,
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.stockQty).toBe(8);
    const adjusted = await agent.post(`/api/products/${id}/stock`).set(hdr).send({
      mode: 'decrease', quantity: 2, reason: 'Damaged in transit',
    });
    expect(adjusted.status).toBe(200);
    expect(adjusted.body.data.stockQty).toBe(6);
    const negative = await agent.post(`/api/products/${id}/stock`).set(hdr).send({
      mode: 'decrease', quantity: 100, reason: 'Too many',
    });
    expect(negative.status).toBe(409);

    setImageUploader(async () => ({ url: 'https://res.cloudinary.com/demo/image/upload/mug.webp', publicId: 'aurion/mug' }));
    const image = await agent.post(`/api/products/${id}/image`).set(hdr).attach('image', Buffer.from('img'), {
      filename: 'mug.webp', contentType: 'image/webp',
    });
    expect(image.status).toBe(200);
    expect(image.body.data.imageUrl).toContain('cloudinary');

    const csv = 'name,sku,purchasePrice,sellingPrice,stockQty,minStock\nBowl,BOWL-1,3,9,4,1\n';
    const imported = await agent.post('/api/products/import').set(hdr).attach('file', Buffer.from(csv), {
      filename: 'products.csv', contentType: 'text/csv',
    });
    expect(imported.status).toBe(201);
    const exported = await agent.get('/api/products/export');
    expect(exported.text).toContain('BOWL-1');
    expect(exported.text).toContain('MUG-1');

    const { agent: other } = await registerOwner(app);
    expect((await other.get(`/api/products/${id}`)).status).toBe(404);
    expect((await other.get('/api/products')).body.data).toHaveLength(0);
    expect((await other.put(`/api/products/${id}`).set(hdr).send({
      name: 'Stolen', sku: 'MUG-1', purchasePrice: 1, sellingPrice: 1, minStock: 0,
    })).status).toBe(404);
  });

  it('deducts stock, blocks oversell, replays idempotency, and restores stock on cancel', async () => {
    const { agent } = await registerOwner(app);
    const product = await createProduct(agent, { sku: 'LAMP-1', stockQty: 2, sellingPrice: 20, purchasePrice: 8 });
    const productId = product.body.data.id;
    const key = 'sale-key-123456';
    const sale = await agent.post('/api/sales').set(hdr).send({
      items: [{ productId, qty: 1 }],
      discountType: 'percent',
      discountValue: 10,
      taxRate: 5,
      paymentMethod: 'card',
      paymentStatus: 'paid',
      idempotencyKey: key,
    });
    expect(sale.status).toBe(201);
    expect(sale.body.data.total).toBe(18.9);
    expect((await agent.get(`/api/products/${productId}`)).body.data.stockQty).toBe(1);
    const replay = await agent.post('/api/sales').set(hdr).send({
      items: [{ productId, qty: 1 }],
      paymentMethod: 'card',
      paymentStatus: 'paid',
      idempotencyKey: key,
    });
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect((await agent.get(`/api/products/${productId}`)).body.data.stockQty).toBe(1);

    const oversells = await Promise.all([
      agent.post('/api/sales').set(hdr).send({
        items: [{ productId, qty: 1 }], paymentMethod: 'cash', paymentStatus: 'paid', idempotencyKey: 'race-a-123456',
      }),
      agent.post('/api/sales').set(hdr).send({
        items: [{ productId, qty: 1 }], paymentMethod: 'cash', paymentStatus: 'paid', idempotencyKey: 'race-b-123456',
      }),
    ]);
    const statuses = oversells.map((res) => res.status).sort();
    expect(statuses).toEqual([201, 409]);
    expect((await agent.get(`/api/products/${productId}`)).body.data.stockQty).toBe(0);

    const completed = oversells.find((res) => res.status === 201);
    const cancelled = await agent.post(`/api/sales/${completed.body.data.id}/cancel`).set(hdr);
    expect(cancelled.status).toBe(200);
    expect((await agent.get(`/api/products/${productId}`)).body.data.stockQty).toBe(1);
    expect((await agent.post(`/api/sales/${completed.body.data.id}/cancel`).set(hdr)).status).toBe(409);

    const invoice = await agent.get(`/api/sales/${sale.body.data.id}/invoice.pdf`).parse((response, callback) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    });
    expect(invoice.headers['content-type']).toMatch(/pdf/);
    expect(invoice.body.slice(0, 4).toString()).toBe('%PDF');
  });

  it('receives a purchase once and reports real sales', async () => {
    const { agent } = await registerOwner(app);
    const product = await createProduct(agent, { sku: 'SOAP-1', stockQty: 1, sellingPrice: 6, purchasePrice: 2 });
    const supplier = await agent.post('/api/suppliers').set(hdr).send({ name: 'Harbor Goods', email: 'hi@harbor.test' });
    expect(supplier.status).toBe(201);
    const purchase = await agent.post('/api/purchases').set(hdr).send({
      supplierId: supplier.body.data.id,
      items: [{ productId: product.body.data.id, qty: 5, cost: 2 }],
      receiveNow: false,
    });
    expect(purchase.status).toBe(201);
    expect((await agent.get(`/api/products/${product.body.data.id}`)).body.data.stockQty).toBe(1);
    const received = await agent.post(`/api/purchases/${purchase.body.data.id}/receive`).set(hdr);
    expect(received.status).toBe(200);
    expect((await agent.get(`/api/products/${product.body.data.id}`)).body.data.stockQty).toBe(6);
    expect((await agent.post(`/api/purchases/${purchase.body.data.id}/receive`).set(hdr)).status).toBe(409);

    await agent.post('/api/sales').set(hdr).send({
      items: [{ productId: product.body.data.id, qty: 2 }],
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      idempotencyKey: 'soap-sale-12345',
    });
    const report = await agent.get('/api/reports/sales?period=daily');
    expect(report.status).toBe(200);
    expect(report.body.data.summary.revenue).toBe(12);
    expect(report.body.data.summary.orders).toBe(1);
    const profit = await agent.get('/api/reports/profit?period=daily');
    expect(profit.body.data.summary.profit).toBe(8);
    const dashboard = await agent.get('/api/dashboard');
    expect(dashboard.body.data.totals.products).toBe(1);
    expect(dashboard.body.data.totals.revenue).toBe(12);
    const csv = await agent.get('/api/reports/sales/export?period=daily&format=csv');
    expect(csv.text).toContain('reference');
    const { agent: other } = await registerOwner(app);
    const isolated = await other.get('/api/reports/sales?period=daily');
    expect(isolated.body.data.summary.revenue).toBe(0);
    expect((await other.get(`/api/purchases/${purchase.body.data.id}`)).status).toBe(404);
  });
});

describe('health', () => {
  it('reports a connected database', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.data.database).toBe('connected');
  });
});

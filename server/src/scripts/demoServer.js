import { MongoMemoryReplSet } from 'mongodb-memory-server';

const replSet = await MongoMemoryReplSet.create({
  replSet: { count: 1, storageEngine: 'wiredTiger' },
  binary: { version: '7.0.14' },
});

process.env.MONGODB_URI = replSet.getUri();
process.env.NODE_ENV = 'development';
process.env.PORT = '4000';
process.env.JWT_ACCESS_SECRET = 'screenshot-access-secret-32chars-min';
process.env.JWT_REFRESH_SECRET = 'screenshot-refresh-secret-32chars-min';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.COOKIE_SECURE = 'false';
process.env.COOKIE_SAMESITE = 'lax';

const bcrypt = (await import('bcrypt')).default;
const { connectDb } = await import('../db.js');
const { ensureReady, Category, Customer, Product, Supplier, User } = await import('../models.js');
const { createPurchase, createSale } = await import('../commerce.js');
const { defaultBusiness, defaultPreferences } = await import('../lib.js');

await connectDb();
await ensureReady();

const owner = await User.create({
  name: 'Ava Quinn',
  email: 'ava@aurion.test',
  phone: '+14155550130',
  passwordHash: await bcrypt.hash('Owner@12345', 12),
  role: 'owner',
  status: 'active',
  authProvider: 'password',
  business: {
    ...defaultBusiness('Ava Quinn'),
    name: 'Northline Supply',
    currency: 'USD',
    currencySymbol: '$',
    taxRate: 8,
    taxName: 'Tax',
    invoicePrefix: 'INV',
  },
  preferences: defaultPreferences(),
});

await User.create({
  name: 'Platform Admin',
  email: 'admin@aurion.test',
  phone: '+14155550199',
  passwordHash: await bcrypt.hash('Admin@12345', 12),
  role: 'admin',
  status: 'active',
  authProvider: 'password',
  business: { ...defaultBusiness('Aurion'), name: 'Aurion Platform' },
  preferences: defaultPreferences(),
});

const category = await Category.create({ owner: owner._id, name: 'Kitchen', description: 'Counter goods' });
const supplier = await Supplier.create({ owner: owner._id, name: 'Harbor Goods', email: 'hi@harbor.test', phone: '+14155551000' });
const customer = await Customer.create({ owner: owner._id, name: 'Milo Chen', email: 'milo@example.com', phone: '+14155551001' });
const mug = await Product.create({
  owner: owner._id, name: 'Ceramic Mug', sku: 'MUG-1', barcode: '100000000001', category: category._id, supplier: supplier._id,
  description: '12oz stoneware', purchasePrice: 4, sellingPrice: 12, stockQty: 24, minStock: 6,
});
const lamp = await Product.create({
  owner: owner._id, name: 'Desk Lamp', sku: 'LAMP-1', barcode: '100000000002', category: category._id, supplier: supplier._id,
  purchasePrice: 18, sellingPrice: 42, stockQty: 8, minStock: 2,
});
await Product.create({
  owner: owner._id, name: 'Citrus Soap', sku: 'SOAP-1', barcode: '100000000003', purchasePrice: 2, sellingPrice: 6, stockQty: 2, minStock: 8,
});

await createPurchase({
  ownerId: owner._id,
  actorId: owner._id,
  input: { supplierId: String(supplier._id), receiveNow: true, items: [{ productId: String(mug._id), qty: 6, cost: 4 }] },
});
await createSale({
  ownerId: owner._id,
  actorId: owner._id,
  input: {
    customerId: String(customer._id),
    items: [{ productId: String(mug._id), qty: 2 }, { productId: String(lamp._id), qty: 1 }],
    discountType: 'fixed',
    discountValue: 2,
    taxRate: 8,
    paymentMethod: 'card',
    paymentStatus: 'paid',
    idempotencyKey: 'demo-sale-northline',
    invoicePrefix: 'INV',
  },
});

const { createApp } = await import('../app.js');
createApp().listen(4000, '0.0.0.0', () => {
  console.log('demo api on 4000');
});

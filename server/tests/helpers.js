import request from 'supertest';

export const hdr = { 'x-aurion-request': '1' };

export async function registerOwner(app, overrides = {}) {
  const email = overrides.email || `owner.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
  const password = overrides.password || 'Owner@12345';
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').set(hdr).send({
    name: overrides.name || 'Ava Quinn',
    email,
    phone: overrides.phone || '+14155550130',
    password,
    confirmPassword: overrides.confirmPassword || password,
  });
  return { agent, res, email, password };
}

export async function createProduct(agent, overrides = {}) {
  const res = await agent.post('/api/products').set(hdr).send({
    name: overrides.name || 'Ceramic Mug',
    sku: overrides.sku || `MUG-${Math.random().toString(16).slice(2, 8)}`,
    barcode: overrides.barcode || '',
    purchasePrice: overrides.purchasePrice ?? 4,
    sellingPrice: overrides.sellingPrice ?? 12,
    stockQty: overrides.stockQty ?? 10,
    minStock: overrides.minStock ?? 2,
    description: overrides.description || 'Stoneware mug',
  });
  return res;
}

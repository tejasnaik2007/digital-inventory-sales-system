import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
  audit,
  checkPassword,
  clearCookies,
  hashPassword,
  issueSession,
  readToken,
  refreshSession,
  requireUser,
  sessionUser,
  validEmail,
  validPassword,
} from './auth.js';
import { cancelSale, createPurchase, createSale, hydratePurchase, hydrateSale, receivePurchase } from './commerce.js';
import {
  HttpError,
  assertWriteHeader,
  cloudinaryConfigured,
  cookieHeader,
  dollars,
  fail,
  googleConfigured,
  id,
  likeTerm,
  meta,
  now,
  ok,
  pageParams,
  parseCookies,
  productDto,
  readBody,
  secureRequest,
  sha256,
  smtpConfigured,
  timingSafeEqual,
  toCents,
  withCookies,
} from './lib.js';
import { pdfResponse, renderPdf } from './pdf.js';

const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

function corsHeaders(request, env) {
  const origin = request.headers.get('origin');
  const self = new URL(request.url).origin;
  const allowed = String(env.CLIENT_URL || '').split(',').map((item) => item.trim()).filter(Boolean);
  if (!origin || (origin !== self && !allowed.includes(origin))) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': 'Content-Type, Authorization, X-Aurion-Request, X-Setup-Token',
    'access-control-expose-headers': 'Content-Disposition',
    vary: 'Origin',
  };
}

function applyCors(response, request, env) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders(request, env))) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

function routeList() {
  return [
    ['GET', '/api/health', health],
    ['GET', '/api/auth/config', authConfig],
    ['POST', '/api/auth/register', register],
    ['POST', '/api/auth/login', login],
    ['POST', '/api/auth/logout', logout],
    ['POST', '/api/auth/refresh', refresh],
    ['GET', '/api/auth/me', me],
    ['POST', '/api/auth/forgot-password', forgot],
    ['POST', '/api/auth/reset-password', resetPassword],
    ['GET', '/api/auth/google', googleStart],
    ['GET', '/api/auth/google/callback', googleCallback],
    ['POST', '/api/setup', setup],
    ['POST', '/api/contact', contact],
    ['GET', '/api/categories', listCategories],
    ['POST', '/api/categories', createCategory],
    ['PUT', '/api/categories/:id', updateCategory],
    ['DELETE', '/api/categories/:id', deleteCategory],
    ['GET', '/api/products/export', exportProducts],
    ['POST', '/api/products/import', importProducts],
    ['GET', '/api/products', listProducts],
    ['POST', '/api/products', createProduct],
    ['GET', '/api/products/:id/movements', productMovements],
    ['POST', '/api/products/:id/stock', adjustStock],
    ['POST', '/api/products/:id/image', uploadProductImage],
    ['DELETE', '/api/products/:id/image', deleteProductImage],
    ['GET', '/api/products/:id', getProduct],
    ['PUT', '/api/products/:id', updateProduct],
    ['DELETE', '/api/products/:id', deleteProduct],
    ['GET', '/api/inventory/alerts', alerts],
    ['GET', '/api/inventory/movements', movements],
    ['GET', '/api/suppliers/:id/report', supplierReport],
    ['GET', '/api/suppliers', listSuppliers],
    ['POST', '/api/suppliers', createSupplier],
    ['PUT', '/api/suppliers/:id', updateSupplier],
    ['DELETE', '/api/suppliers/:id', deleteSupplier],
    ['GET', '/api/customers/:id', getCustomer],
    ['GET', '/api/customers', listCustomers],
    ['POST', '/api/customers', createCustomer],
    ['PUT', '/api/customers/:id', updateCustomer],
    ['DELETE', '/api/customers/:id', deleteCustomer],
    ['GET', '/api/sales/:id/invoice.pdf', invoice],
    ['POST', '/api/sales/:id/cancel', cancel],
    ['GET', '/api/sales/:id', getSale],
    ['GET', '/api/sales', listSales],
    ['POST', '/api/sales', postSale],
    ['POST', '/api/purchases/:id/receive', receive],
    ['GET', '/api/purchases/:id', getPurchase],
    ['GET', '/api/purchases', listPurchases],
    ['POST', '/api/purchases', postPurchase],
    ['GET', '/api/dashboard', dashboard],
    ['GET', '/api/reports/:kind/export', exportReport],
    ['GET', '/api/reports/:kind', report],
    ['GET', '/api/notifications', notifications],
    ['POST', '/api/notifications/read-all', readAll],
    ['POST', '/api/notifications/:id/read', readOne],
    ['GET', '/api/settings', settingsGet],
    ['PUT', '/api/settings/profile', settingsProfile],
    ['PUT', '/api/settings/password', settingsPassword],
    ['PUT', '/api/settings/business', settingsBusiness],
    ['PUT', '/api/settings/preferences', settingsPrefs],
    ['POST', '/api/settings/logo', settingsLogo],
    ['POST', '/api/admin/login', adminLogin],
    ['POST', '/api/admin/logout', logout],
    ['GET', '/api/admin/me', adminMe],
    ['GET', '/api/admin/stats', adminStats],
    ['GET', '/api/admin/users', adminUsers],
    ['PATCH', '/api/admin/users/:id', adminPatchUser],
    ['GET', '/api/admin/audit', adminAudit],
    ['GET', '/api/admin/categories', adminCategories],
    ['PATCH', '/api/admin/categories/:id', adminPatchCategory],
    ['GET', '/api/admin/monitoring', adminMonitoring],
  ].map(([method, pattern, handler]) => ({ method, parts: pattern.split('/').filter(Boolean), handler }));
}

const routes = routeList();

function matchRoute(method, pathname) {
  const got = pathname.split('/').filter(Boolean);
  for (const route of routes) {
    if (route.method !== method || route.parts.length !== got.length) continue;
    const params = {};
    let matched = true;
    for (let i = 0; i < route.parts.length; i += 1) {
      if (route.parts[i].startsWith(':')) params[route.parts[i].slice(1)] = decodeURIComponent(got[i]);
      else if (route.parts[i] !== got[i]) matched = false;
    }
    if (matched) return { route, params };
  }
  return null;
}

export async function handleApi(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  try {
    assertWriteHeader(request);
    const url = new URL(request.url);
    const found = matchRoute(request.method, url.pathname);
    if (!found) throw new HttpError(404, 'Not found');
    const response = await found.route.handler(request, env, url, found.params);
    return applyCors(response, request, env);
  } catch (err) {
    return applyCors(fail(err), request, env);
  }
}

async function health(_request, env) {
  let database = 'disconnected';
  try {
    await env.DB.prepare('SELECT 1 AS ok').first();
    database = 'connected';
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'db_ping_failed', error: err.message }));
  }
  return ok({
    status: database === 'connected' ? 'ok' : 'degraded',
    uptimeSeconds: 0,
    database,
    timestamp: now(),
  }, database === 'connected' ? 200 : 503);
}

function authConfig(_request, env) {
  return ok({ googleEnabled: googleConfigured(env) });
}

async function register(request, env) {
  const body = await readBody(request);
  if (!body.name || String(body.name).trim().length < 2) throw new HttpError(400, 'Enter your full name');
  if (!validEmail(body.email)) throw new HttpError(400, 'Enter a valid email');
  if (!body.phone || String(body.phone).trim().length < 7) throw new HttpError(400, 'Enter a valid phone number');
  if (!validPassword(body.password)) throw new HttpError(400, 'Use at least 8 characters with a letter and a number');
  if (body.password !== body.confirmPassword) throw new HttpError(400, 'Passwords do not match');
  const email = String(body.email).trim().toLowerCase();
  const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (existing) throw new HttpError(409, 'An account with this email already exists');
  const stamp = now();
  const userId = id();
  const name = String(body.name).trim();
  await env.DB.prepare(`
    INSERT INTO users (
      id, name, email, phone, password_hash, role, status, auth_provider, business_name, business_phone,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'owner', 'active', 'password', ?, ?, ?, ?)
  `).bind(userId, name, email, String(body.phone).trim(), await hashPassword(env, body.password), `${name}'s Business`, String(body.phone).trim(), stamp, stamp).run();
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
  const cookies = await issueSession(env, user, true, secureRequest(request));
  await audit(env, request, { actorId: user.id, ownerId: user.id, action: 'register', entity: 'user', entityId: user.id, message: 'Account created' });
  return withCookies(ok(sessionUser(user), 201), cookies);
}

async function login(request, env) {
  const body = await readBody(request);
  const user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(String(body.email || '').toLowerCase()).first();
  const match = await checkPassword(body.password || '', user?.password_hash);
  if (!user || !match) throw new HttpError(401, 'Invalid email or password');
  if (user.status !== 'active') throw new HttpError(403, 'This account is suspended');
  if (user.role === 'admin') throw new HttpError(403, 'Use the admin sign-in page');
  const cookies = await issueSession(env, user, Boolean(body.rememberMe), secureRequest(request));
  await audit(env, request, { actorId: user.id, ownerId: user.id, action: 'login', entity: 'user', entityId: user.id, message: 'Signed in' });
  return withCookies(ok(sessionUser(user)), cookies);
}

async function adminLogin(request, env) {
  const body = await readBody(request);
  const user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(String(body.email || '').toLowerCase()).first();
  const match = await checkPassword(body.password || '', user?.password_hash);
  if (!user || !match || user.role !== 'admin') throw new HttpError(401, 'Invalid email or password');
  if (user.status !== 'active') throw new HttpError(403, 'This account is suspended');
  const cookies = await issueSession(env, user, Boolean(body.rememberMe), secureRequest(request));
  await audit(env, request, { actorId: user.id, ownerId: null, action: 'admin_login', entity: 'user', entityId: user.id, message: 'Admin signed in' });
  return withCookies(ok(sessionUser(user)), cookies);
}

async function logout(request, env) {
  const token = parseCookies(request).aurion_refresh;
  if (token) {
    const payload = await readToken(token, env.JWT_REFRESH_SECRET, 'refresh');
    if (payload) await env.DB.prepare('DELETE FROM refresh_tokens WHERE user_id = ? AND token_hash = ?').bind(payload.sub, await sha256(token)).run();
  }
  return withCookies(ok({ message: 'Signed out' }), clearCookies(secureRequest(request)));
}

async function refresh(request, env) {
  const { user, cookies } = await refreshSession(request, env);
  return withCookies(ok(sessionUser(user)), cookies);
}

async function me(request, env) {
  return ok(sessionUser(await requireUser(request, env)));
}

async function adminMe(request, env) {
  return ok(sessionUser(await requireUser(request, env, 'admin')));
}

async function forgot(request, env) {
  if (!smtpConfigured(env)) throw new HttpError(503, 'Email delivery is not configured');
  await readBody(request);
  throw new HttpError(503, 'Email delivery is not available on the Cloudflare runtime');
}

async function resetPassword(request, env) {
  const body = await readBody(request);
  if (!body.token) throw new HttpError(400, 'This reset link is invalid or has expired');
  if (!validPassword(body.password) || body.password !== body.confirmPassword) throw new HttpError(400, 'Passwords do not match');
  const reset = await env.DB.prepare(
    'SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?',
  ).bind(await sha256(body.token), now()).first();
  if (!reset) throw new HttpError(400, 'This reset link is invalid or has expired');
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ? AND status = ?').bind(reset.user_id, 'active').first();
  if (!user) throw new HttpError(400, 'This reset link is invalid or has expired');
  const stamp = now();
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash = ?, auth_provider = ?, updated_at = ? WHERE id = ?').bind(
      await hashPassword(env, body.password),
      user.google_id ? 'both' : 'password',
      stamp,
      user.id,
    ),
    env.DB.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').bind(stamp, reset.id),
    env.DB.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').bind(user.id),
  ]);
  return ok({ message: 'Password updated. You can sign in now.' });
}

function googleStart(request, env) {
  const origin = new URL(request.url).origin;
  if (!googleConfigured(env)) {
    const acceptsJson = (request.headers.get('accept') || '').includes('application/json');
    if (acceptsJson) throw new HttpError(503, 'Google sign-in is not configured', { code: 'google_not_configured' });
    return new Response(null, { status: 302, headers: { location: `${origin}/login?error=google_not_configured` } });
  }
  const state = crypto.randomUUID().replace(/-/g, '');
  const redirect = `${origin}/api/auth/google/callback`;
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  url.searchParams.set('redirect_uri', redirect);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('prompt', 'select_account');
  url.searchParams.set('state', state);
  const headers = new Headers({ location: url.toString() });
  headers.append('set-cookie', cookieHeader('aurion_oauth_state', state, { maxAge: 600, secure: secureRequest(request) }));
  return new Response(null, { status: 302, headers });
}

async function googleCallback(request, env) {
  const origin = new URL(request.url).origin;
  const fail = (code) => Response.redirect(`${origin}/login?error=${code}`, 302);
  if (!googleConfigured(env)) return fail('google_not_configured');
  const url = new URL(request.url);
  if (url.searchParams.get('error')) return fail('google_denied');
  const state = url.searchParams.get('state') || '';
  const saved = parseCookies(request).aurion_oauth_state || '';
  if (!state || !timingSafeEqual(state, saved)) return fail('google_state');
  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: url.searchParams.get('code') || '',
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${origin}/api/auth/google/callback`,
        grant_type: 'authorization_code',
      }),
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.id_token) return fail('google_failed');
    const { payload } = await jwtVerify(tokens.id_token, googleKeys, { audience: env.GOOGLE_CLIENT_ID });
    if (!payload.email || payload.email_verified !== true) return fail('google_failed');
    const profile = { sub: payload.sub, email: String(payload.email).toLowerCase(), name: payload.name || String(payload.email).split('@')[0] };
    const user = await linkGoogle(env, profile);
    if (user.status !== 'active') return fail('account_suspended');
    const cookies = await issueSession(env, user, true, secureRequest(request));
    const next = user.role === 'admin' ? '/admin' : '/dashboard';
    const headers = new Headers({ location: `${origin}/auth/callback?next=${encodeURIComponent(next)}` });
    for (const cookie of cookies) headers.append('set-cookie', cookie);
    headers.append('set-cookie', cookieHeader('aurion_oauth_state', '', { maxAge: 0, secure: secureRequest(request) }));
    return new Response(null, { status: 302, headers });
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'google_callback_failed', error: err.message }));
    return fail('google_failed');
  }
}

async function linkGoogle(env, profile) {
  let user = await env.DB.prepare('SELECT * FROM users WHERE google_id = ?').bind(profile.sub).first();
  if (user) return user;
  user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(profile.email).first();
  const stamp = now();
  if (user) {
    if (user.google_id && user.google_id !== profile.sub) throw new HttpError(409, 'This email is linked to a different Google account');
    await env.DB.prepare('UPDATE users SET google_id = ?, auth_provider = ?, updated_at = ? WHERE id = ?').bind(
      profile.sub, user.password_hash ? 'both' : 'google', stamp, user.id,
    ).run();
    return env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  }
  const userId = id();
  await env.DB.prepare(`
    INSERT INTO users (id, name, email, role, status, google_id, auth_provider, business_name, created_at, updated_at)
    VALUES (?, ?, ?, 'owner', 'active', ?, 'google', ?, ?, ?)
  `).bind(userId, profile.name.slice(0, 80), profile.email, profile.sub, `${profile.name.slice(0, 80)}'s Business`, stamp, stamp).run();
  return env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
}

async function setup(request, env) {
  const token = request.headers.get('x-setup-token') || '';
  if (!env.SETUP_TOKEN) throw new HttpError(503, 'Setup is not configured');
  if (!token || !timingSafeEqual(token, env.SETUP_TOKEN)) throw new HttpError(401, 'Setup token is invalid');
  const existing = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").first();
  if (existing) throw new HttpError(409, 'Setup is already complete');
  const body = await readBody(request);
  if (!validEmail(body.email) || !validPassword(body.password)) throw new HttpError(400, 'Enter an admin email and a strong password');
  const stamp = now();
  const userId = id();
  await env.DB.prepare(`
    INSERT INTO users (id, name, email, phone, password_hash, role, status, auth_provider, business_name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'admin', 'active', 'password', 'Aurion Platform', ?, ?)
  `).bind(userId, String(body.name || 'Aurion Admin').slice(0, 80), String(body.email).toLowerCase(), String(body.phone || ''), await hashPassword(env, body.password), stamp, stamp).run();
  return ok({ id: userId, email: String(body.email).toLowerCase(), role: 'admin' }, 201);
}

async function contact(request, env) {
  const body = await readBody(request);
  if (!body.name || !validEmail(body.email) || !body.message || String(body.message).trim().length < 10) {
    throw new HttpError(400, 'Enter your name, email, and a message');
  }
  await env.DB.prepare(
    'INSERT INTO inquiries (id, name, email, company, message, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).bind(id(), String(body.name).trim(), String(body.email).toLowerCase(), String(body.company || ''), String(body.message).trim(), now()).run();
  if (!smtpConfigured(env)) {
    return ok({ message: 'Thanks. We received your message. Email delivery is not configured, so it was saved only.' }, 201);
  }
  return ok({ message: 'Thanks. We received your message.' }, 201);
}

async function owner(request, env) {
  return requireUser(request, env, 'owner');
}

async function listCategories(request, env) {
  const user = await owner(request, env);
  const rows = await env.DB.prepare('SELECT * FROM categories WHERE owner_id = ? ORDER BY name').bind(user.id).all();
  return ok(rows.results.map(categoryDto));
}

async function createCategory(request, env) {
  const user = await owner(request, env);
  const body = await readBody(request);
  if (!body.name) throw new HttpError(400, 'Enter a category name');
  const stamp = now();
  const categoryId = id();
  try {
    await env.DB.prepare(
      'INSERT INTO categories (id, owner_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(categoryId, user.id, String(body.name).trim(), String(body.description || ''), stamp, stamp).run();
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) throw new HttpError(409, 'That category already exists');
    throw err;
  }
  const row = await env.DB.prepare('SELECT * FROM categories WHERE id = ? AND owner_id = ?').bind(categoryId, user.id).first();
  return ok(categoryDto(row), 201);
}

async function updateCategory(request, env, _url, params) {
  const user = await owner(request, env);
  const body = await readBody(request);
  const stamp = now();
  const row = await env.DB.prepare(
    'UPDATE categories SET name = ?, description = ?, updated_at = ? WHERE id = ? AND owner_id = ? RETURNING *',
  ).bind(String(body.name || '').trim(), String(body.description || ''), stamp, params.id, user.id).first();
  if (!row) throw new HttpError(404, 'Category not found');
  return ok(categoryDto(row));
}

async function deleteCategory(request, env, _url, params) {
  const user = await owner(request, env);
  const used = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM products WHERE owner_id = ? AND category_id = ? AND is_active = 1',
  ).bind(user.id, params.id).first();
  if (used.n) throw new HttpError(409, 'This category still has products');
  const result = await env.DB.prepare('DELETE FROM categories WHERE id = ? AND owner_id = ?').bind(params.id, user.id).run();
  if (!result.meta.changes) throw new HttpError(404, 'Category not found');
  return ok({ message: 'Category deleted' });
}

function categoryDto(row) {
  return { id: row.id, name: row.name, description: row.description, isActive: Boolean(row.is_active) };
}

const productSelect = `
  SELECT p.*, c.name AS category_name, s.name AS supplier_name
  FROM products p
  LEFT JOIN categories c ON c.id = p.category_id AND c.owner_id = p.owner_id
  LEFT JOIN suppliers s ON s.id = p.supplier_id AND s.owner_id = p.owner_id
`;

async function listProducts(request, env, url) {
  const user = await owner(request, env);
  const { page, limit, offset } = pageParams(url);
  const where = ['p.owner_id = ?', 'p.is_active = 1'];
  const binds = [user.id];
  const q = url.searchParams.get('q');
  if (q) {
    where.push("(p.name LIKE ? ESCAPE '\\' OR p.sku LIKE ? ESCAPE '\\' OR p.barcode LIKE ? ESCAPE '\\')");
    const term = likeTerm(q);
    binds.push(term, term, term);
  }
  if (url.searchParams.get('category')) {
    where.push('p.category_id = ?');
    binds.push(url.searchParams.get('category'));
  }
  if (url.searchParams.get('supplier')) {
    where.push('p.supplier_id = ?');
    binds.push(url.searchParams.get('supplier'));
  }
  const stock = url.searchParams.get('stock');
  if (stock === 'out') where.push('p.stock_qty <= 0');
  if (stock === 'low') where.push('p.stock_qty > 0 AND p.stock_qty <= p.min_stock');
  if (stock === 'in') where.push('p.stock_qty > p.min_stock');
  const sorts = { name: 'p.name', sku: 'p.sku', stock: 'p.stock_qty', price: 'p.selling_price_cents', created: 'p.created_at' };
  const sort = sorts[url.searchParams.get('sort')] || 'p.created_at';
  const direction = url.searchParams.get('order') === 'asc' ? 'ASC' : 'DESC';
  const clause = where.join(' AND ');
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM products p WHERE ${clause}`).bind(...binds).first();
  const rows = await env.DB.prepare(`${productSelect} WHERE ${clause} ORDER BY ${sort} ${direction} LIMIT ? OFFSET ?`).bind(...binds, limit, offset).all();
  return jsonPage(rows.results.map(productDto), meta(page, limit, total.n));
}

function jsonPage(data, pageMeta) {
  return new Response(JSON.stringify({ success: true, data, meta: pageMeta }), { headers: { 'content-type': 'application/json; charset=utf-8' } });
}

async function getProduct(request, env, _url, params) {
  const user = await owner(request, env);
  const row = await env.DB.prepare(`${productSelect} WHERE p.id = ? AND p.owner_id = ? AND p.is_active = 1`).bind(params.id, user.id).first();
  if (!row) throw new HttpError(404, 'Product not found');
  return ok(productDto(row));
}

async function ownedRef(db, table, refId, ownerId, label) {
  if (!refId) return null;
  const row = await db.prepare(`SELECT id FROM ${table} WHERE id = ? AND owner_id = ? AND is_active = 1`).bind(refId, ownerId).first();
  if (!row) throw new HttpError(400, `${label} not found`);
  return row.id;
}

async function createProduct(request, env) {
  const user = await owner(request, env);
  const body = await readBody(request);
  if (!body.name) throw new HttpError(400, 'Enter a product name');
  const categoryId = await ownedRef(env.DB, 'categories', body.categoryId, user.id, 'Category');
  const supplierId = await ownedRef(env.DB, 'suppliers', body.supplierId, user.id, 'Supplier');
  const stamp = now();
  const productId = id();
  const sku = String(body.sku || `SKU-${productId.slice(0, 8)}`).toUpperCase();
  const stock = Number(body.stockQty || 0);
  if (!Number.isInteger(stock) || stock < 0) throw new HttpError(400, 'Stock must be a whole number');
  try {
    await env.DB.prepare(`
      INSERT INTO products (
        id, owner_id, name, sku, barcode, category_id, supplier_id, description, purchase_price_cents,
        selling_price_cents, stock_qty, min_stock, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      productId, user.id, String(body.name).trim(), sku, String(body.barcode || '').trim(), categoryId, supplierId,
      String(body.description || ''), toCents(body.purchasePrice), toCents(body.sellingPrice), stock, Number(body.minStock || 0), stamp, stamp,
    ).run();
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) throw new HttpError(409, 'That SKU or barcode is already in use');
    throw err;
  }
  if (stock) {
    await env.DB.prepare(`
      INSERT INTO inventory_transactions (id, owner_id, product_id, type, quantity_change, stock_after, reason, actor_id, created_at)
      VALUES (?, ?, ?, 'opening', ?, ?, 'Opening stock', ?, ?)
    `).bind(id(), user.id, productId, stock, stock, user.id, stamp).run();
  }
  const row = await env.DB.prepare(`${productSelect} WHERE p.id = ? AND p.owner_id = ?`).bind(productId, user.id).first();
  return ok(productDto(row), 201);
}

async function updateProduct(request, env, _url, params) {
  const user = await owner(request, env);
  const body = await readBody(request);
  const current = await env.DB.prepare('SELECT * FROM products WHERE id = ? AND owner_id = ? AND is_active = 1').bind(params.id, user.id).first();
  if (!current) throw new HttpError(404, 'Product not found');
  const categoryId = await ownedRef(env.DB, 'categories', body.categoryId, user.id, 'Category');
  const supplierId = await ownedRef(env.DB, 'suppliers', body.supplierId, user.id, 'Supplier');
  try {
    await env.DB.prepare(`
      UPDATE products SET name = ?, sku = ?, barcode = ?, category_id = ?, supplier_id = ?, description = ?,
        purchase_price_cents = ?, selling_price_cents = ?, min_stock = ?, updated_at = ?
      WHERE id = ? AND owner_id = ?
    `).bind(
      String(body.name || current.name).trim(), String(body.sku || current.sku).toUpperCase(), String(body.barcode || '').trim(),
      categoryId, supplierId, String(body.description || ''), toCents(body.purchasePrice), toCents(body.sellingPrice),
      Number(body.minStock || 0), now(), params.id, user.id,
    ).run();
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) throw new HttpError(409, 'That SKU or barcode is already in use');
    throw err;
  }
  const row = await env.DB.prepare(`${productSelect} WHERE p.id = ? AND p.owner_id = ?`).bind(params.id, user.id).first();
  return ok(productDto(row));
}

async function deleteProduct(request, env, _url, params) {
  const user = await owner(request, env);
  const product = await env.DB.prepare('SELECT * FROM products WHERE id = ? AND owner_id = ? AND is_active = 1').bind(params.id, user.id).first();
  if (!product) throw new HttpError(404, 'Product not found');
  const sales = await env.DB.prepare('SELECT COUNT(*) AS n FROM sale_items WHERE owner_id = ? AND product_id = ?').bind(user.id, params.id).first();
  const purchases = await env.DB.prepare('SELECT COUNT(*) AS n FROM purchase_items WHERE owner_id = ? AND product_id = ?').bind(user.id, params.id).first();
  if (sales.n || purchases.n) {
    await env.DB.prepare('UPDATE products SET is_active = 0, updated_at = ? WHERE id = ? AND owner_id = ?').bind(now(), params.id, user.id).run();
    return ok({ archived: true, message: 'Product archived because it has history' });
  }
  await env.DB.prepare('DELETE FROM inventory_transactions WHERE owner_id = ? AND product_id = ?').bind(user.id, params.id).run();
  await env.DB.prepare('DELETE FROM products WHERE id = ? AND owner_id = ?').bind(params.id, user.id).run();
  return ok({ message: 'Product deleted' });
}

async function adjustStock(request, env, _url, params) {
  const user = await owner(request, env);
  const body = await readBody(request);
  const qty = Number(body.quantity);
  if (!Number.isInteger(qty) || qty < 0) throw new HttpError(400, 'Quantity must be a whole number');
  if (!body.reason || String(body.reason).trim().length < 2) throw new HttpError(400, 'Enter a reason');
  const product = await env.DB.prepare('SELECT * FROM products WHERE id = ? AND owner_id = ? AND is_active = 1').bind(params.id, user.id).first();
  if (!product) throw new HttpError(404, 'Product not found');
  const stamp = now();
  let change = qty;
  const statements = [];
  if (body.mode === 'increase') {
    statements.push(env.DB.prepare('UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ? AND owner_id = ?').bind(qty, stamp, params.id, user.id));
  } else if (body.mode === 'decrease') {
    if (qty < 1) throw new HttpError(400, 'Enter a quantity of at least 1');
    change = -qty;
    statements.push(env.DB.prepare('UPDATE products SET stock_qty = stock_qty - ?, updated_at = ? WHERE id = ? AND owner_id = ? AND stock_qty >= ?').bind(qty, stamp, params.id, user.id, qty));
  } else if (body.mode === 'set') {
    change = qty - product.stock_qty;
    statements.push(env.DB.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ? AND owner_id = ?').bind(qty, stamp, params.id, user.id));
  } else throw new HttpError(400, 'Choose increase, decrease, or set');
  statements.push(env.DB.prepare('INSERT INTO batch_guard (ok) SELECT CASE WHEN changes() = 1 THEN 1 ELSE 0 END'));
  if (change !== 0) {
    statements.push(env.DB.prepare(`
      INSERT INTO inventory_transactions (id, owner_id, product_id, type, quantity_change, stock_after, reason, actor_id, created_at)
      SELECT ?, ?, id, 'adjustment', ?, stock_qty, ?, ?, ?
      FROM products WHERE id = ? AND owner_id = ?
    `).bind(id(), user.id, change, String(body.reason).trim(), user.id, stamp, params.id, user.id));
  }
  try {
    await env.DB.batch(statements);
  } catch (err) {
    if (String(err.message || err).includes('division by zero') || String(err.message || err).includes('CHECK')) {
      throw new HttpError(409, 'That adjustment would make stock negative');
    }
    throw err;
  }
  const row = await env.DB.prepare(`${productSelect} WHERE p.id = ? AND p.owner_id = ?`).bind(params.id, user.id).first();
  return ok(productDto(row));
}

async function productMovements(request, env, url, params) {
  const user = await owner(request, env);
  const product = await env.DB.prepare('SELECT id FROM products WHERE id = ? AND owner_id = ?').bind(params.id, user.id).first();
  if (!product) throw new HttpError(404, 'Product not found');
  const { page, limit, offset } = pageParams(url);
  const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM inventory_transactions WHERE owner_id = ? AND product_id = ?').bind(user.id, params.id).first();
  const rows = await env.DB.prepare(
    'SELECT * FROM inventory_transactions WHERE owner_id = ? AND product_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?',
  ).bind(user.id, params.id, limit, offset).all();
  return jsonPage(rows.results.map(movementDto), meta(page, limit, total.n));
}

function movementDto(row) {
  return {
    id: row.id,
    type: row.type,
    quantityChange: row.quantity_change,
    stockAfter: row.stock_after,
    reason: row.reason,
    product: row.product_name ? { id: row.product_id, name: row.product_name, sku: row.product_sku } : { id: row.product_id },
    createdAt: row.created_at,
  };
}

async function movements(request, env, url) {
  const user = await owner(request, env);
  const { page, limit, offset } = pageParams(url);
  const where = ['t.owner_id = ?'];
  const binds = [user.id];
  if (url.searchParams.get('productId')) {
    where.push('t.product_id = ?');
    binds.push(url.searchParams.get('productId'));
  }
  const clause = where.join(' AND ');
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM inventory_transactions t WHERE ${clause}`).bind(...binds).first();
  const rows = await env.DB.prepare(`
    SELECT t.*, p.name AS product_name, p.sku AS product_sku
    FROM inventory_transactions t
    JOIN products p ON p.id = t.product_id AND p.owner_id = t.owner_id
    WHERE ${clause} ORDER BY t.created_at DESC LIMIT ? OFFSET ?
  `).bind(...binds, limit, offset).all();
  return jsonPage(rows.results.map(movementDto), meta(page, limit, total.n));
}

async function alerts(request, env) {
  const user = await owner(request, env);
  const rows = await env.DB.prepare(`${productSelect} WHERE p.owner_id = ? AND p.is_active = 1 AND p.stock_qty <= p.min_stock ORDER BY p.stock_qty`).bind(user.id).all();
  return ok(rows.results.map(productDto));
}

async function uploadProductImage(request, env, _url, params) {
  const user = await owner(request, env);
  if (!cloudinaryConfigured(env)) throw new HttpError(503, 'Image upload is not configured');
  const product = await env.DB.prepare('SELECT * FROM products WHERE id = ? AND owner_id = ? AND is_active = 1').bind(params.id, user.id).first();
  if (!product) throw new HttpError(404, 'Product not found');
  const form = await request.formData();
  const file = form.get('image');
  if (!file || typeof file === 'string') throw new HttpError(400, 'Choose an image');
  const uploaded = await uploadCloudinary(env, file, `products/${user.id}`);
  await env.DB.prepare('UPDATE products SET image_url = ?, image_public_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?').bind(uploaded.url, uploaded.publicId, now(), params.id, user.id).run();
  return ok({ imageUrl: uploaded.url });
}

async function deleteProductImage(request, env, _url, params) {
  const user = await owner(request, env);
  const result = await env.DB.prepare(
    'UPDATE products SET image_url = \'\', image_public_id = \'\', updated_at = ? WHERE id = ? AND owner_id = ?',
  ).bind(now(), params.id, user.id).run();
  if (!result.meta.changes) throw new HttpError(404, 'Product not found');
  return ok({ message: 'Image removed' });
}

async function uploadCloudinary(env, file, folder) {
  const timestamp = Math.floor(Date.now() / 1000);
  const cloudFolder = `${env.CLOUDINARY_FOLDER || 'aurion'}/${folder}`;
  const toSign = `folder=${cloudFolder}&timestamp=${timestamp}${env.CLOUDINARY_API_SECRET}`;
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(toSign));
  const signature = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const body = new FormData();
  body.set('file', file);
  body.set('api_key', env.CLOUDINARY_API_KEY);
  body.set('timestamp', String(timestamp));
  body.set('folder', cloudFolder);
  body.set('signature', signature);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`, { method: 'POST', body });
  const payload = await response.json();
  if (!response.ok || !payload.secure_url) throw new HttpError(502, 'Image upload failed');
  return { url: payload.secure_url, publicId: payload.public_id };
}

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function exportProducts(request, env) {
  const user = await owner(request, env);
  const rows = await env.DB.prepare(`${productSelect} WHERE p.owner_id = ? AND p.is_active = 1 ORDER BY p.name`).bind(user.id).all();
  const lines = [['name', 'sku', 'barcode', 'category', 'supplier', 'purchasePrice', 'sellingPrice', 'stockQty', 'minStock', 'description']];
  for (const row of rows.results) {
    lines.push([row.name, row.sku, row.barcode, row.category_name || '', row.supplier_name || '', dollars(row.purchase_price_cents), dollars(row.selling_price_cents), row.stock_qty, row.min_stock, row.description]);
  }
  const csv = lines.map((line) => line.map(csvEscape).join(',')).join('\n');
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="aurion-products.csv"' } });
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
      } else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (char !== '\r') cell += char;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((entry) => entry.some((value) => String(value).trim() !== ''));
}

async function importProducts(request, env) {
  const user = await owner(request, env);
  const form = await request.formData();
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError(400, 'Choose a CSV file');
  const table = parseCsv(await file.text());
  if (table.length < 2) throw new HttpError(400, 'The CSV needs a header and at least one row');
  const header = table[0].map((cell) => cell.trim().toLowerCase());
  const index = (name) => header.indexOf(name);
  for (const required of ['name', 'purchaseprice', 'sellingprice', 'stockqty']) {
    if (!header.includes(required)) throw new HttpError(400, `Missing column ${required}`);
  }
  let imported = 0;
  for (const [offset, cells] of table.slice(1).entries()) {
    const pick = (name) => (index(name) >= 0 ? String(cells[index(name)] || '').trim() : '');
    const stock = Number(pick('stockqty'));
    const productId = id();
    const stamp = now();
    let categoryId = null;
    if (pick('category')) {
      const name = pick('category');
      let category = await env.DB.prepare('SELECT id FROM categories WHERE owner_id = ? AND name = ?').bind(user.id, name).first();
      if (!category) {
        categoryId = id();
        await env.DB.prepare('INSERT INTO categories (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(categoryId, user.id, name, stamp, stamp).run();
      } else categoryId = category.id;
    }
    let supplierId = null;
    if (pick('supplier')) {
      const name = pick('supplier');
      let supplier = await env.DB.prepare('SELECT id FROM suppliers WHERE owner_id = ? AND name = ?').bind(user.id, name).first();
      if (!supplier) {
        supplierId = id();
        await env.DB.prepare('INSERT INTO suppliers (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(supplierId, user.id, name, stamp, stamp).run();
      } else supplierId = supplier.id;
    }
    const sku = (pick('sku') || `SKU-${productId.slice(0, 8)}`).toUpperCase();
    try {
      await env.DB.prepare(`
        INSERT INTO products (id, owner_id, name, sku, barcode, category_id, supplier_id, description, purchase_price_cents, selling_price_cents, stock_qty, min_stock, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(productId, user.id, pick('name'), sku, pick('barcode'), categoryId, supplierId, pick('description'), toCents(pick('purchaseprice')), toCents(pick('sellingprice')), stock, Number(pick('minstock') || 0), stamp, stamp).run();
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) throw new HttpError(409, `SKU ${sku} already exists on row ${offset + 2}`);
      throw err;
    }
    if (stock) {
      await env.DB.prepare(`
        INSERT INTO inventory_transactions (id, owner_id, product_id, type, quantity_change, stock_after, reason, actor_id, created_at)
        VALUES (?, ?, ?, 'import', ?, ?, 'CSV import', ?, ?)
      `).bind(id(), user.id, productId, stock, stock, user.id, stamp).run();
    }
    imported += 1;
  }
  return ok({ imported }, 201);
}

function partyDto(row) {
  return {
    id: row.id, name: row.name, company: row.company || '', email: row.email || '', phone: row.phone || '',
    address: row.address || '', notes: row.notes || '', isActive: Boolean(row.is_active), createdAt: row.created_at,
  };
}

async function listSuppliers(request, env, url) {
  const user = await owner(request, env);
  const { page, limit, offset } = pageParams(url);
  const q = url.searchParams.get('q');
  const where = 'owner_id = ? AND is_active = 1' + (q ? " AND (name LIKE ? ESCAPE '\\' OR company LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')" : '');
  const term = likeTerm(q || '');
  const binds = q ? [user.id, term, term, term] : [user.id];
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM suppliers WHERE ${where}`).bind(...binds).first();
  const rows = await env.DB.prepare(`SELECT * FROM suppliers WHERE ${where} ORDER BY name LIMIT ? OFFSET ?`).bind(...binds, limit, offset).all();
  return jsonPage(rows.results.map(partyDto), meta(page, limit, total.n));
}

async function createSupplier(request, env) {
  const user = await owner(request, env);
  const body = await readBody(request);
  if (!body.name) throw new HttpError(400, 'Enter a supplier name');
  const stamp = now();
  const supplierId = id();
  await env.DB.prepare(`
    INSERT INTO suppliers (id, owner_id, name, company, email, phone, address, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(supplierId, user.id, String(body.name).trim(), String(body.company || ''), String(body.email || ''), String(body.phone || ''), String(body.address || ''), String(body.notes || ''), stamp, stamp).run();
  const row = await env.DB.prepare('SELECT * FROM suppliers WHERE id = ? AND owner_id = ?').bind(supplierId, user.id).first();
  return ok(partyDto(row), 201);
}

async function updateSupplier(request, env, _url, params) {
  const user = await owner(request, env);
  const body = await readBody(request);
  const row = await env.DB.prepare(`
    UPDATE suppliers SET name = ?, company = ?, email = ?, phone = ?, address = ?, notes = ?, updated_at = ?
    WHERE id = ? AND owner_id = ? AND is_active = 1 RETURNING *
  `).bind(String(body.name || '').trim(), String(body.company || ''), String(body.email || ''), String(body.phone || ''), String(body.address || ''), String(body.notes || ''), now(), params.id, user.id).first();
  if (!row) throw new HttpError(404, 'Supplier not found');
  return ok(partyDto(row));
}

async function deleteSupplier(request, env, _url, params) {
  const user = await owner(request, env);
  const products = await env.DB.prepare('SELECT COUNT(*) AS n FROM products WHERE owner_id = ? AND supplier_id = ? AND is_active = 1').bind(user.id, params.id).first();
  const purchases = await env.DB.prepare('SELECT COUNT(*) AS n FROM purchases WHERE owner_id = ? AND supplier_id = ?').bind(user.id, params.id).first();
  if (products.n || purchases.n) throw new HttpError(409, 'This supplier is used by products or purchases');
  const result = await env.DB.prepare('DELETE FROM suppliers WHERE id = ? AND owner_id = ?').bind(params.id, user.id).run();
  if (!result.meta.changes) throw new HttpError(404, 'Supplier not found');
  return ok({ message: 'Supplier deleted' });
}

async function supplierReport(request, env, _url, params) {
  const user = await owner(request, env);
  const supplier = await env.DB.prepare('SELECT * FROM suppliers WHERE id = ? AND owner_id = ?').bind(params.id, user.id).first();
  if (!supplier) throw new HttpError(404, 'Supplier not found');
  const rows = await env.DB.prepare('SELECT * FROM purchases WHERE owner_id = ? AND supplier_id = ? ORDER BY ordered_at DESC LIMIT 50').bind(user.id, supplier.id).all();
  const received = rows.results.filter((row) => row.status === 'received');
  return ok({
    supplier: partyDto(supplier),
    orders: rows.results.length,
    received: received.length,
    receivedValue: dollars(received.reduce((sum, row) => sum + row.total_cents, 0)),
    history: rows.results.map((row) => ({ id: row.id, reference: row.reference, total: dollars(row.total_cents), status: row.status, orderedAt: row.ordered_at })),
  });
}

async function listCustomers(request, env, url) {
  const user = await owner(request, env);
  const { page, limit, offset } = pageParams(url);
  const active = url.searchParams.get('active');
  const where = ['owner_id = ?'];
  const binds = [user.id];
  if (active === 'false') where.push('is_active = 0');
  else if (active !== 'all') where.push('is_active = 1');
  const q = url.searchParams.get('q');
  if (q) {
    where.push("(name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\')");
    const term = likeTerm(q);
    binds.push(term, term, term);
  }
  const clause = where.join(' AND ');
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM customers WHERE ${clause}`).bind(...binds).first();
  const rows = await env.DB.prepare(`SELECT * FROM customers WHERE ${clause} ORDER BY name LIMIT ? OFFSET ?`).bind(...binds, limit, offset).all();
  const data = [];
  for (const row of rows.results) {
    const spent = await env.DB.prepare(
      "SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents), 0) AS total FROM sales WHERE owner_id = ? AND customer_id = ? AND status = 'completed'",
    ).bind(user.id, row.id).first();
    data.push({ ...partyDto(row), totalSpent: dollars(spent.total), orders: spent.orders });
  }
  return jsonPage(data, meta(page, limit, total.n));
}

async function createCustomer(request, env) {
  const user = await owner(request, env);
  const body = await readBody(request);
  if (!body.name) throw new HttpError(400, 'Enter a customer name');
  const stamp = now();
  const customerId = id();
  await env.DB.prepare(`
    INSERT INTO customers (id, owner_id, name, company, email, phone, address, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(customerId, user.id, String(body.name).trim(), String(body.company || ''), String(body.email || ''), String(body.phone || ''), String(body.address || ''), String(body.notes || ''), stamp, stamp).run();
  const row = await env.DB.prepare('SELECT * FROM customers WHERE id = ? AND owner_id = ?').bind(customerId, user.id).first();
  return ok(partyDto(row), 201);
}

async function getCustomer(request, env, _url, params) {
  const user = await owner(request, env);
  const customer = await env.DB.prepare('SELECT * FROM customers WHERE id = ? AND owner_id = ?').bind(params.id, user.id).first();
  if (!customer) throw new HttpError(404, 'Customer not found');
  const sales = await env.DB.prepare('SELECT * FROM sales WHERE owner_id = ? AND customer_id = ? ORDER BY sold_at DESC LIMIT 100').bind(user.id, customer.id).all();
  const completed = sales.results.filter((sale) => sale.status === 'completed');
  return ok({
    ...partyDto(customer),
    totalSpent: dollars(completed.reduce((sum, sale) => sum + sale.total_cents, 0)),
    orders: completed.length,
    sales: sales.results.map((sale) => ({ id: sale.id, reference: sale.reference, total: dollars(sale.total_cents), status: sale.status, soldAt: sale.sold_at })),
  });
}

async function updateCustomer(request, env, _url, params) {
  const user = await owner(request, env);
  const body = await readBody(request);
  const row = await env.DB.prepare(`
    UPDATE customers SET name = ?, company = ?, email = ?, phone = ?, address = ?, notes = ?, updated_at = ?
    WHERE id = ? AND owner_id = ? RETURNING *
  `).bind(String(body.name || '').trim(), String(body.company || ''), String(body.email || ''), String(body.phone || ''), String(body.address || ''), String(body.notes || ''), now(), params.id, user.id).first();
  if (!row) throw new HttpError(404, 'Customer not found');
  return ok(partyDto(row));
}

async function deleteCustomer(request, env, url, params) {
  const user = await owner(request, env);
  const customer = await env.DB.prepare('SELECT * FROM customers WHERE id = ? AND owner_id = ?').bind(params.id, user.id).first();
  if (!customer) throw new HttpError(404, 'Customer not found');
  const sales = await env.DB.prepare('SELECT COUNT(*) AS n FROM sales WHERE owner_id = ? AND customer_id = ?').bind(user.id, params.id).first();
  if (sales.n && url.searchParams.get('soft') !== 'true') {
    throw new HttpError(409, 'This customer has sales. Archive them instead of deleting.', { code: 'CUSTOMER_HAS_SALES' });
  }
  if (sales.n || url.searchParams.get('soft') === 'true') {
    await env.DB.prepare('UPDATE customers SET is_active = 0, deleted_at = ?, updated_at = ? WHERE id = ? AND owner_id = ?').bind(now(), now(), params.id, user.id).run();
    return ok({ archived: true });
  }
  await env.DB.prepare('DELETE FROM customers WHERE id = ? AND owner_id = ?').bind(params.id, user.id).run();
  return ok({ message: 'Customer deleted' });
}

async function listSales(request, env, url) {
  const user = await owner(request, env);
  const { page, limit, offset } = pageParams(url);
  const where = ['s.owner_id = ?'];
  const binds = [user.id];
  if (url.searchParams.get('status')) { where.push('s.status = ?'); binds.push(url.searchParams.get('status')); }
  if (url.searchParams.get('q')) { where.push("s.reference LIKE ? ESCAPE '\\'"); binds.push(likeTerm(url.searchParams.get('q'))); }
  const clause = where.join(' AND ');
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM sales s WHERE ${clause}`).bind(...binds).first();
  const rows = await env.DB.prepare(`
    SELECT s.*, c.name AS customer_name FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id AND c.owner_id = s.owner_id
    WHERE ${clause} ORDER BY s.sold_at DESC LIMIT ? OFFSET ?
  `).bind(...binds, limit, offset).all();
  return jsonPage(rows.results.map((sale) => ({
    id: sale.id,
    reference: sale.reference,
    customer: sale.customer_id ? { id: sale.customer_id, name: sale.customer_name } : null,
    total: dollars(sale.total_cents),
    paymentMethod: sale.payment_method,
    paymentStatus: sale.payment_status,
    status: sale.status,
    soldAt: sale.sold_at,
  })), meta(page, limit, total.n));
}

async function postSale(request, env) {
  const user = await owner(request, env);
  const body = await readBody(request);
  if (!['cash', 'card', 'transfer', 'upi', 'other'].includes(body.paymentMethod)) throw new HttpError(400, 'Choose a payment method');
  if (!['paid', 'partial', 'unpaid'].includes(body.paymentStatus)) throw new HttpError(400, 'Choose a payment status');
  const result = await createSale(env, user, body);
  if (!result.replayed) await audit(env, request, { actorId: user.id, ownerId: user.id, action: 'create', entity: 'sale', entityId: result.sale.id, message: result.sale.reference });
  return new Response(JSON.stringify({ success: true, data: result.sale, replayed: result.replayed }), {
    status: result.replayed ? 200 : 201,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

async function getSale(request, env, _url, params) {
  const user = await owner(request, env);
  return ok(await hydrateSale(env.DB, user.id, params.id));
}

async function cancel(request, env, _url, params) {
  const user = await owner(request, env);
  const sale = await cancelSale(env, user, params.id);
  await audit(env, request, { actorId: user.id, ownerId: user.id, action: 'cancel', entity: 'sale', entityId: sale.id, message: `Cancelled ${sale.reference}` });
  return ok(sale);
}

async function invoice(request, env, _url, params) {
  const user = await owner(request, env);
  const sale = await hydrateSale(env.DB, user.id, params.id);
  const lines = [
    user.business_name || 'Aurion',
    `Invoice ${sale.reference}`,
    `Bill to: ${sale.customer?.name || 'Walk-in customer'}`,
    `Status: ${sale.status}`,
    `Subtotal: ${sale.subtotal.toFixed(2)}`,
    `Discount: ${sale.discountAmount.toFixed(2)}`,
    `Tax: ${sale.taxAmount.toFixed(2)}`,
    `Total: ${sale.total.toFixed(2)}`,
    ...sale.items.map((item) => `${item.name}  ${item.qty} x ${item.price.toFixed(2)} = ${item.total.toFixed(2)}`),
  ];
  return pdfResponse(renderPdf(lines), `${sale.reference}.pdf`);
}

async function listPurchases(request, env, url) {
  const user = await owner(request, env);
  const { page, limit, offset } = pageParams(url);
  const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM purchases WHERE owner_id = ?').bind(user.id).first();
  const rows = await env.DB.prepare(`
    SELECT p.*, s.name AS supplier_name FROM purchases p
    JOIN suppliers s ON s.id = p.supplier_id AND s.owner_id = p.owner_id
    WHERE p.owner_id = ? ORDER BY p.ordered_at DESC LIMIT ? OFFSET ?
  `).bind(user.id, limit, offset).all();
  return jsonPage(rows.results.map((row) => ({
    id: row.id,
    reference: row.reference,
    supplier: { id: row.supplier_id, name: row.supplier_name },
    total: dollars(row.total_cents),
    status: row.status,
    orderedAt: row.ordered_at,
    receivedAt: row.received_at,
  })), meta(page, limit, total.n));
}

async function postPurchase(request, env) {
  const user = await owner(request, env);
  const result = await createPurchase(env, user, await readBody(request));
  return new Response(JSON.stringify({ success: true, data: result.purchase, replayed: result.replayed }), {
    status: result.replayed ? 200 : 201,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

async function getPurchase(request, env, _url, params) {
  const user = await owner(request, env);
  return ok(await hydratePurchase(env.DB, user.id, params.id));
}

async function receive(request, env, _url, params) {
  const user = await owner(request, env);
  return ok(await receivePurchase(env, user, params.id));
}

function rangeStart(range) {
  const start = new Date();
  const days = range === '7d' ? 6 : range === '12m' ? 364 : 29;
  start.setUTCDate(start.getUTCDate() - days);
  start.setUTCHours(0, 0, 0, 0);
  return start.toISOString();
}

async function dashboard(request, env, url) {
  const user = await owner(request, env);
  const month = new Date();
  month.setUTCDate(1);
  month.setUTCHours(0, 0, 0, 0);
  const inventory = await env.DB.prepare(`
    SELECT COUNT(*) AS products, COALESCE(SUM(stock_qty), 0) AS stock_qty, COALESCE(SUM(stock_qty * purchase_price_cents), 0) AS inventory_value
    FROM products WHERE owner_id = ? AND is_active = 1
  `).bind(user.id).first();
  const revenue = await env.DB.prepare("SELECT COALESCE(SUM(total_cents), 0) AS revenue FROM sales WHERE owner_id = ? AND status = 'completed'").bind(user.id).first();
  const monthSales = await env.DB.prepare("SELECT COALESCE(SUM(total_cents), 0) AS total, COUNT(*) AS count FROM sales WHERE owner_id = ? AND status = 'completed' AND sold_at >= ?").bind(user.id, month.toISOString()).first();
  const low = await env.DB.prepare('SELECT COUNT(*) AS n FROM products WHERE owner_id = ? AND is_active = 1 AND stock_qty > 0 AND stock_qty <= min_stock').bind(user.id).first();
  const out = await env.DB.prepare('SELECT COUNT(*) AS n FROM products WHERE owner_id = ? AND is_active = 1 AND stock_qty <= 0').bind(user.id).first();
  const start = rangeStart(url.searchParams.get('range'));
  const format = url.searchParams.get('range') === '12m' ? 7 : 10;
  const revenueRows = await env.DB.prepare(`
    SELECT substr(sold_at, 1, ${format}) AS label, SUM(total_cents) AS revenue
    FROM sales WHERE owner_id = ? AND status = 'completed' AND sold_at >= ?
    GROUP BY label ORDER BY label
  `).bind(user.id, start).all();
  const cogsRows = await env.DB.prepare(`
    SELECT substr(s.sold_at, 1, ${format}) AS label, SUM(i.qty * i.cost_cents) AS cogs
    FROM sale_items i JOIN sales s ON s.id = i.sale_id AND s.owner_id = i.owner_id
    WHERE i.owner_id = ? AND s.status = 'completed' AND s.sold_at >= ?
    GROUP BY label
  `).bind(user.id, start).all();
  const cogs = new Map(cogsRows.results.map((row) => [row.label, row.cogs]));
  const recent = await env.DB.prepare(`
    SELECT s.*, c.name AS customer_name FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id AND c.owner_id = s.owner_id
    WHERE s.owner_id = ? ORDER BY s.sold_at DESC LIMIT 6
  `).bind(user.id).all();
  const activity = await env.DB.prepare('SELECT * FROM audit_logs WHERE owner_id = ? ORDER BY created_at DESC LIMIT 8').bind(user.id).all();
  const top = await env.DB.prepare(`
    SELECT i.product_id AS id, i.name, i.sku, SUM(i.qty) AS qty, SUM(i.total_cents) AS revenue
    FROM sale_items i JOIN sales s ON s.id = i.sale_id AND s.owner_id = i.owner_id
    WHERE i.owner_id = ? AND s.status = 'completed'
    GROUP BY i.product_id, i.name, i.sku ORDER BY qty DESC LIMIT 5
  `).bind(user.id).all();
  return ok({
    totals: {
      products: inventory.products,
      stockQty: inventory.stock_qty,
      inventoryValue: dollars(inventory.inventory_value),
      revenue: dollars(revenue.revenue),
      monthlySales: dollars(monthSales.total),
      monthlyOrders: monthSales.count,
      lowStock: low.n,
      outOfStock: out.n,
    },
    revenueChart: revenueRows.results.map((row) => ({
      label: row.label,
      revenue: dollars(row.revenue),
      profit: dollars(row.revenue - (cogs.get(row.label) || 0)),
    })),
    topProducts: top.results.map((row) => ({ id: row.id, name: row.name, sku: row.sku, qty: row.qty, revenue: dollars(row.revenue) })),
    recentSales: recent.results.map((sale) => ({
      id: sale.id, reference: sale.reference, total: dollars(sale.total_cents), status: sale.status, soldAt: sale.sold_at, customer: sale.customer_name || 'Walk-in',
    })),
    recentActivity: activity.results.map((row) => ({ id: row.id, action: row.action, entity: row.entity, message: row.message, createdAt: row.created_at })),
  });
}

function periodStart(period) {
  const start = new Date();
  if (period === 'daily') start.setUTCHours(0, 0, 0, 0);
  else if (period === 'weekly') { start.setUTCDate(start.getUTCDate() - 6); start.setUTCHours(0, 0, 0, 0); }
  else if (period === 'annual') { start.setUTCMonth(0, 1); start.setUTCHours(0, 0, 0, 0); }
  else { start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0); }
  return start.toISOString();
}

async function buildReport(env, user, kind, period) {
  const start = periodStart(period);
  const end = now();
  if (kind === 'sales' || kind === 'profit' || kind === 'revenue') {
    const sales = await env.DB.prepare(
      "SELECT * FROM sales WHERE owner_id = ? AND status = 'completed' AND sold_at >= ? AND sold_at <= ? ORDER BY sold_at",
    ).bind(user.id, start, end).all();
    const cogs = await env.DB.prepare(`
      SELECT COALESCE(SUM(i.qty * i.cost_cents), 0) AS cogs
      FROM sale_items i JOIN sales s ON s.id = i.sale_id AND s.owner_id = i.owner_id
      WHERE i.owner_id = ? AND s.status = 'completed' AND s.sold_at >= ? AND s.sold_at <= ?
    `).bind(user.id, start, end).first();
    const revenue = sales.results.reduce((sum, sale) => sum + sale.total_cents, 0);
    const buckets = new Map();
    for (const sale of sales.results) {
      const label = sale.sold_at.slice(0, 10);
      const bucket = buckets.get(label) || { label, revenue: 0, orders: 0 };
      bucket.revenue += sale.total_cents;
      bucket.orders += 1;
      buckets.set(label, bucket);
    }
    return {
      kind, period: period || 'monthly', from: start, to: end,
      summary: { orders: sales.results.length, revenue: dollars(revenue), cogs: dollars(cogs.cogs), profit: dollars(revenue - cogs.cogs) },
      series: [...buckets.values()].map((row) => ({ label: row.label, revenue: dollars(row.revenue), orders: row.orders })),
      rows: sales.results.map((sale) => ({ reference: sale.reference, date: sale.sold_at, total: dollars(sale.total_cents), paymentMethod: sale.payment_method })),
    };
  }
  if (kind === 'inventory') {
    const products = await env.DB.prepare('SELECT * FROM products WHERE owner_id = ? AND is_active = 1 ORDER BY name').bind(user.id).all();
    const value = products.results.reduce((sum, product) => sum + product.stock_qty * product.purchase_price_cents, 0);
    return {
      kind, period, from: start, to: end,
      summary: {
        products: products.results.length,
        stockQty: products.results.reduce((sum, product) => sum + product.stock_qty, 0),
        inventoryValue: dollars(value),
        lowStock: products.results.filter((product) => product.stock_qty > 0 && product.stock_qty <= product.min_stock).length,
        outOfStock: products.results.filter((product) => product.stock_qty <= 0).length,
      },
      series: products.results.slice(0, 12).map((product) => ({ label: product.name, stock: product.stock_qty, value: dollars(product.stock_qty * product.purchase_price_cents) })),
      rows: products.results.map((product) => ({ name: product.name, sku: product.sku, stockQty: product.stock_qty, value: dollars(product.stock_qty * product.purchase_price_cents) })),
    };
  }
  if (kind === 'purchases') {
    const rows = await env.DB.prepare(`
      SELECT p.*, s.name AS supplier_name FROM purchases p
      JOIN suppliers s ON s.id = p.supplier_id AND s.owner_id = p.owner_id
      WHERE p.owner_id = ? AND p.status = 'received' AND p.received_at >= ? ORDER BY p.received_at
    `).bind(user.id, start).all();
    return {
      kind, period, from: start, to: end,
      summary: { orders: rows.results.length, spend: dollars(rows.results.reduce((sum, row) => sum + row.total_cents, 0)) },
      series: rows.results.map((row) => ({ label: row.reference, spend: dollars(row.total_cents) })),
      rows: rows.results.map((row) => ({ reference: row.reference, supplier: row.supplier_name, total: dollars(row.total_cents), receivedAt: row.received_at })),
    };
  }
  if (kind === 'movements') {
    const rows = await env.DB.prepare(`
      SELECT t.*, p.name AS product_name, p.sku AS product_sku
      FROM inventory_transactions t JOIN products p ON p.id = t.product_id AND p.owner_id = t.owner_id
      WHERE t.owner_id = ? AND t.created_at >= ? ORDER BY t.created_at DESC LIMIT 1000
    `).bind(user.id, start).all();
    return {
      kind, period, from: start, to: end,
      summary: { movements: rows.results.length },
      series: [],
      rows: rows.results.map((row) => ({ date: row.created_at, product: row.product_name, sku: row.product_sku, type: row.type, quantityChange: row.quantity_change, stockAfter: row.stock_after, reason: row.reason })),
    };
  }
  if (kind === 'bestsellers') {
    const rows = await env.DB.prepare(`
      SELECT i.name, i.sku, SUM(i.qty) AS qty, SUM(i.total_cents) AS revenue
      FROM sale_items i JOIN sales s ON s.id = i.sale_id AND s.owner_id = i.owner_id
      WHERE i.owner_id = ? AND s.status = 'completed' AND s.sold_at >= ?
      GROUP BY i.product_id, i.name, i.sku ORDER BY qty DESC LIMIT 20
    `).bind(user.id, start).all();
    return {
      kind, period, from: start, to: end,
      summary: { products: rows.results.length },
      series: rows.results.map((row) => ({ label: row.name, qty: row.qty, revenue: dollars(row.revenue) })),
      rows: rows.results.map((row) => ({ name: row.name, sku: row.sku, qty: row.qty, revenue: dollars(row.revenue) })),
    };
  }
  throw new HttpError(404, 'Unknown report');
}

async function report(request, env, url, params) {
  const user = await owner(request, env);
  return ok(await buildReport(env, user, params.kind, url.searchParams.get('period') || 'monthly'));
}

async function exportReport(request, env, url, params) {
  const user = await owner(request, env);
  const data = await buildReport(env, user, params.kind, url.searchParams.get('period') || 'monthly');
  const headers = data.rows[0] ? Object.keys(data.rows[0]) : ['info'];
  if (url.searchParams.get('format') === 'pdf') {
    const lines = [`${params.kind} report`, ...Object.entries(data.summary).map(([key, value]) => `${key}: ${value}`), headers.join(' | ')];
    for (const row of data.rows) lines.push(headers.map((key) => row[key]).join(' | '));
    return pdfResponse(renderPdf(lines), `aurion-${params.kind}.pdf`);
  }
  const csv = [headers, ...data.rows.map((row) => headers.map((key) => row[key]))].map((line) => line.map(csvEscape).join(',')).join('\n');
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="aurion-${params.kind}.csv"` } });
}

async function notifications(request, env) {
  const user = await owner(request, env);
  const rows = await env.DB.prepare('SELECT * FROM notifications WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50').bind(user.id).all();
  return ok(rows.results.map((row) => ({ id: row.id, type: row.type, title: row.title, body: row.body, read: Boolean(row.read), link: row.link, createdAt: row.created_at })));
}

async function readAll(request, env) {
  const user = await owner(request, env);
  await env.DB.prepare('UPDATE notifications SET read = 1 WHERE owner_id = ? AND read = 0').bind(user.id).run();
  return ok({ read: true });
}

async function readOne(request, env, _url, params) {
  const user = await owner(request, env);
  const result = await env.DB.prepare('UPDATE notifications SET read = 1 WHERE id = ? AND owner_id = ?').bind(params.id, user.id).run();
  if (!result.meta.changes) throw new HttpError(404, 'Notification not found');
  return ok({ id: params.id, read: true });
}

async function settingsGet(request, env) {
  return ok(sessionUser(await owner(request, env)));
}

async function settingsProfile(request, env) {
  const user = await owner(request, env);
  const body = await readBody(request);
  const email = String(body.email || '').toLowerCase();
  if (!validEmail(email)) throw new HttpError(400, 'Enter a valid email');
  const clash = await env.DB.prepare('SELECT id FROM users WHERE email = ? AND id <> ?').bind(email, user.id).first();
  if (clash) throw new HttpError(409, 'An account with this email already exists');
  await env.DB.prepare('UPDATE users SET name = ?, phone = ?, email = ?, updated_at = ? WHERE id = ?').bind(String(body.name || '').trim(), String(body.phone || '').trim(), email, now(), user.id).run();
  return ok(sessionUser(await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()));
}

async function settingsPassword(request, env) {
  const user = await owner(request, env);
  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  const body = await readBody(request);
  if (fresh.password_hash && !(await checkPassword(body.currentPassword || '', fresh.password_hash))) {
    throw new HttpError(400, 'Current password is incorrect');
  }
  if (!validPassword(body.password) || body.password !== body.confirmPassword) throw new HttpError(400, 'Passwords do not match');
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash = ?, auth_provider = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(env, body.password), fresh.google_id ? 'both' : 'password', now(), user.id),
    env.DB.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').bind(user.id),
  ]);
  return ok({ message: 'Password updated. Sign in again on other devices.' });
}

async function settingsBusiness(request, env) {
  const user = await owner(request, env);
  const body = await readBody(request);
  await env.DB.prepare(`
    UPDATE users SET business_name = ?, business_email = ?, business_phone = ?, business_address = ?, currency = ?,
      currency_symbol = ?, tax_rate = ?, tax_name = ?, invoice_prefix = ?, updated_at = ? WHERE id = ?
  `).bind(
    String(body.name || '').trim(), String(body.email || ''), String(body.phone || ''), String(body.address || ''),
    String(body.currency || 'USD').toUpperCase(), String(body.currencySymbol || '$'), Number(body.taxRate || 0),
    String(body.taxName || 'Tax'), String(body.invoicePrefix || 'INV').toUpperCase(), now(), user.id,
  ).run();
  return ok(sessionUser(await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()));
}

async function settingsPrefs(request, env) {
  const user = await owner(request, env);
  const body = await readBody(request);
  const notes = body.notifications || {};
  await env.DB.prepare(`
    UPDATE users SET theme = ?, notify_low_stock = ?, notify_sales = ?, notify_email = ?, updated_at = ? WHERE id = ?
  `).bind(body.theme === 'light' ? 'light' : 'dark', notes.lowStock ? 1 : 0, notes.sales ? 1 : 0, notes.email ? 1 : 0, now(), user.id).run();
  return ok(sessionUser(await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()));
}

async function settingsLogo(request, env) {
  const user = await owner(request, env);
  if (!cloudinaryConfigured(env)) throw new HttpError(503, 'Image upload is not configured');
  const form = await request.formData();
  const file = form.get('image');
  if (!file || typeof file === 'string') throw new HttpError(400, 'Choose an image');
  const uploaded = await uploadCloudinary(env, file, `logos/${user.id}`);
  await env.DB.prepare('UPDATE users SET logo_url = ?, logo_public_id = ?, updated_at = ? WHERE id = ?').bind(uploaded.url, uploaded.publicId, now(), user.id).run();
  return ok({ logoUrl: uploaded.url });
}

async function adminStats(request, env) {
  await requireUser(request, env, 'admin');
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const registered = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner'").first();
  const active = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND status = 'active'").first();
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND status = 'active' AND last_login_at >= ?").bind(since).first();
  const suspended = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'suspended'").first();
  const products = await env.DB.prepare('SELECT COUNT(*) AS n FROM products WHERE is_active = 1').first();
  const sales = await env.DB.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(total_cents), 0) AS revenue FROM sales WHERE status = 'completed'").first();
  const start = new Date();
  start.setUTCDate(start.getUTCDate() - 13);
  start.setUTCHours(0, 0, 0, 0);
  const signups = await env.DB.prepare(`
    SELECT substr(created_at, 1, 10) AS label, COUNT(*) AS count FROM users
    WHERE role = 'owner' AND created_at >= ? GROUP BY label ORDER BY label
  `).bind(start.toISOString()).all();
  const activity = await env.DB.prepare(`
    SELECT a.*, u.email AS actor_email FROM audit_logs a
    LEFT JOIN users u ON u.id = a.actor_id
    ORDER BY a.created_at DESC LIMIT 8
  `).all();
  return ok({
    registeredUsers: registered.n,
    activeUsers: active.n,
    recentlyActive: recent.n,
    suspendedUsers: suspended.n,
    products: products.n,
    sales: sales.count,
    revenue: dollars(sales.revenue),
    signups: signups.results,
    activity: activity.results.map((row) => ({ id: row.id, action: row.action, message: row.message, actor: row.actor_email || '', createdAt: row.created_at })),
  });
}

async function adminUsers(request, env) {
  await requireUser(request, env, 'admin');
  const rows = await env.DB.prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT 200').all();
  return ok(rows.results.map(sessionUser));
}

async function adminPatchUser(request, env, _url, params) {
  const admin = await requireUser(request, env, 'admin');
  const body = await readBody(request);
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(params.id).first();
  if (!user) throw new HttpError(404, 'User not found');
  const demoting = user.role === 'admin' && (body.role === 'owner' || body.status === 'suspended');
  if (demoting) {
    const others = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active' AND id <> ?").bind(user.id).first();
    if (!others.n) throw new HttpError(409, 'At least one active admin is required');
  }
  if (user.id === admin.id && body.status === 'suspended') throw new HttpError(409, 'You cannot suspend your own account');
  await env.DB.prepare('UPDATE users SET status = ?, role = ?, updated_at = ? WHERE id = ?').bind(body.status || user.status, body.role || user.role, now(), user.id).run();
  return ok(sessionUser(await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()));
}

async function adminAudit(request, env) {
  await requireUser(request, env, 'admin');
  const rows = await env.DB.prepare(`
    SELECT a.*, u.email AS actor_email FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
    ORDER BY a.created_at DESC LIMIT 200
  `).all();
  return ok(rows.results.map((row) => ({ id: row.id, action: row.action, entity: row.entity, message: row.message, actor: row.actor_email || '', ip: row.ip, createdAt: row.created_at })));
}

async function adminCategories(request, env) {
  await requireUser(request, env, 'admin');
  const rows = await env.DB.prepare(`
    SELECT c.*, u.email AS owner_email FROM categories c JOIN users u ON u.id = c.owner_id ORDER BY c.created_at DESC LIMIT 300
  `).all();
  return ok(rows.results.map((row) => ({ id: row.id, name: row.name, isActive: Boolean(row.is_active), owner: { id: row.owner_id, email: row.owner_email } })));
}

async function adminPatchCategory(request, env, _url, params) {
  await requireUser(request, env, 'admin');
  const body = await readBody(request);
  if (typeof body.isActive !== 'boolean') throw new HttpError(400, 'isActive must be true or false');
  const row = await env.DB.prepare('UPDATE categories SET is_active = ?, updated_at = ? WHERE id = ? RETURNING *').bind(body.isActive ? 1 : 0, now(), params.id).first();
  if (!row) throw new HttpError(404, 'Category not found');
  return ok({ id: row.id, name: row.name, isActive: Boolean(row.is_active) });
}

async function adminMonitoring(request, env) {
  await requireUser(request, env, 'admin');
  const started = Date.now();
  await env.DB.prepare('SELECT 1').first();
  return ok({
    status: 'ok',
    startedAt: now(),
    uptimeSeconds: 0,
    node: 'workerd',
    database: { status: 'connected', pingMs: Date.now() - started },
    memory: { rss: 0, heapUsed: 0, heapTotal: 0 },
  });
}

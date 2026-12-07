export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = extra.code;
    this.errors = extra.errors;
  }
}

export function json(status, body, headers) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('content-type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

export function ok(data, status = 200, extra = {}) {
  return json(status, { success: true, data, ...extra });
}

export function fail(error) {
  const status = error instanceof HttpError ? error.status : 500;
  const message = error instanceof HttpError ? error.message : 'Something went wrong';
  const body = { success: false, message };
  if (error instanceof HttpError && error.errors) body.errors = error.errors;
  if (error instanceof HttpError && error.code) body.code = error.code;
  if (!(error instanceof HttpError)) {
    console.error(JSON.stringify({ level: 'error', msg: error?.message, name: error?.name }));
  }
  return json(status, body);
}

export function id() {
  return crypto.randomUUID();
}

export function now() {
  return new Date().toISOString();
}

export function toCents(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new HttpError(400, 'Invalid amount');
  return Math.round(number * 100);
}

export function fromCents(cents) {
  return Math.round(Number(cents)) / 100;
}

export function dollars(cents) {
  return fromCents(cents);
}

export function parseCookies(request) {
  const out = {};
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const text = part.trim();
    if (!text) continue;
    const eq = text.indexOf('=');
    if (eq === -1) continue;
    out[text.slice(0, eq)] = decodeURIComponent(text.slice(eq + 1));
  }
  return out;
}

export function cookieHeader(name, value, { maxAge, secure }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAge != null) parts.push(`Max-Age=${maxAge}`);
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function withCookies(response, cookies) {
  const headers = new Headers(response.headers);
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(response.body, { status: response.status, headers });
}

export function secureRequest(request) {
  return new URL(request.url).protocol === 'https:';
}

export async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function timingSafeEqual(left, right) {
  const a = new TextEncoder().encode(String(left));
  const b = new TextEncoder().encode(String(right));
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone || '',
    role: row.role,
    status: row.status,
    authProvider: row.auth_provider,
    hasPassword: Boolean(row.password_hash),
    business: {
      name: row.business_name,
      email: row.business_email,
      phone: row.business_phone,
      address: row.business_address,
      logoUrl: row.logo_url,
      logoPublicId: row.logo_public_id,
      currency: row.currency,
      currencySymbol: row.currency_symbol,
      taxRate: row.tax_rate,
      taxName: row.tax_name,
      invoicePrefix: row.invoice_prefix,
    },
    preferences: {
      theme: row.theme,
      notifications: {
        lowStock: Boolean(row.notify_low_stock),
        sales: Boolean(row.notify_sales),
        email: Boolean(row.notify_email),
      },
    },
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
  };
}

export function stockStatus(row) {
  if (row.stock_qty <= 0) return 'out';
  if (row.stock_qty <= row.min_stock) return 'low';
  return 'in';
}

export function productDto(row) {
  return {
    id: row.id,
    name: row.name,
    sku: row.sku,
    barcode: row.barcode || '',
    category: row.category_id ? { id: row.category_id, name: row.category_name || '' } : null,
    supplier: row.supplier_id ? { id: row.supplier_id, name: row.supplier_name || '' } : null,
    description: row.description || '',
    purchasePrice: dollars(row.purchase_price_cents),
    sellingPrice: dollars(row.selling_price_cents),
    stockQty: row.stock_qty,
    minStock: row.min_stock,
    imageUrl: row.image_url || '',
    isActive: Boolean(row.is_active),
    inventoryValue: dollars(row.stock_qty * row.purchase_price_cents),
    stockStatus: stockStatus(row),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function pageParams(url) {
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '20', 10) || 20));
  return { page, limit, offset: (page - 1) * limit };
}

export function meta(page, limit, total) {
  return { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) };
}

export function likeTerm(value) {
  return `%${String(value || '').trim().replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export function isStockFailure(error) {
  const message = String(error?.message || error);
  return message.includes('division by zero') || message.includes('CHECK constraint');
}

export function calculateSale({ lines, discountType = 'fixed', discountValue = 0, taxRate = 0 }) {
  if (!lines.length) throw new HttpError(400, 'Add at least one product');
  const items = lines.map((line) => {
    const qty = Number(line.qty);
    if (!Number.isInteger(qty) || qty < 1) throw new HttpError(400, 'Quantity must be a positive whole number');
    const lineTotal = qty * line.priceCents;
    return { ...line, qty, lineTotal };
  });
  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  let discount = discountType === 'percent'
    ? Math.round((subtotal * Number(discountValue)) / 100)
    : toCents(discountValue || 0);
  if (discount < 0) throw new HttpError(400, 'Discount cannot be negative');
  if (discountType === 'percent' && (discountValue < 0 || discountValue > 100)) {
    throw new HttpError(400, 'Percent discount must be between 0 and 100');
  }
  if (discount > subtotal) throw new HttpError(400, 'Discount cannot exceed the subtotal');
  const taxable = subtotal - discount;
  const tax = Math.round((taxable * Number(taxRate)) / 100);
  return { items, subtotal, discount, tax, total: taxable + tax };
}

export async function readBody(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return {};
  const type = request.headers.get('content-type') || '';
  if (type.includes('application/json')) {
    try {
      return await request.json();
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'invalid_json', error: err.message }));
      throw new HttpError(400, 'Invalid JSON body');
    }
  }
  return {};
}

export function assertWriteHeader(request) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
  if (request.headers.get('x-aurion-request') === '1') return;
  throw new HttpError(403, 'Missing request verification header');
}

export function configured(env, ...keys) {
  return keys.every((key) => String(env[key] || '').trim() !== '');
}

export function googleConfigured(env) {
  return configured(env, 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET');
}

export function smtpConfigured(env) {
  return configured(env, 'SMTP_HOST');
}

export function cloudinaryConfigured(env) {
  return configured(env, 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET');
}

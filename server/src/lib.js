import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { config } from './config.js';
import { ApiError } from './errors.js';
import { AuditLog } from './models.js';

export function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function toCents(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new ApiError(400, 'Invalid amount');
  return Math.round(number * 100);
}

export function fromCents(cents) {
  return Math.round(cents) / 100;
}

export function calculateSale({ lines, discountType = 'fixed', discountValue = 0, taxRate = 0 }) {
  if (!lines.length) throw new ApiError(400, 'Add at least one product');
  const items = lines.map((line) => {
    const qty = Number(line.qty);
    if (!Number.isInteger(qty) || qty < 1) throw new ApiError(400, 'Quantity must be a positive whole number');
    const lineTotal = fromCents(qty * toCents(line.price));
    return { ...line, qty, lineTotal };
  });
  const subtotal = fromCents(items.reduce((sum, item) => sum + toCents(item.lineTotal), 0));
  let discountCents = discountType === 'percent'
    ? Math.round((toCents(subtotal) * Number(discountValue)) / 100)
    : toCents(discountValue || 0);
  if (discountCents < 0) throw new ApiError(400, 'Discount cannot be negative');
  if (discountType === 'percent' && (discountValue < 0 || discountValue > 100)) {
    throw new ApiError(400, 'Percent discount must be between 0 and 100');
  }
  if (discountCents > toCents(subtotal)) throw new ApiError(400, 'Discount cannot exceed the subtotal');
  const taxable = toCents(subtotal) - discountCents;
  const tax = fromCents(Math.round((taxable * Number(taxRate)) / 100));
  const total = fromCents(taxable + toCents(tax));
  return {
    items,
    subtotal,
    discount: fromCents(discountCents),
    tax,
    total,
  };
}

export function authCookieOptions(maxAge) {
  const sameSite = config.cookieSameSite === 'none' ? 'none' : 'lax';
  const options = {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite,
    path: '/',
  };
  if (sameSite === 'none') options.partitioned = true;
  if (maxAge) options.maxAge = maxAge;
  return options;
}

export function signAccess(user) {
  return jwt.sign(
    { sub: String(user._id), role: user.role, typ: 'access' },
    config.accessSecret,
    { expiresIn: '15m' },
  );
}

export function signRefresh(user, expiresIn) {
  return jwt.sign(
    { sub: String(user._id), role: user.role, typ: 'refresh', jti: crypto.randomBytes(16).toString('hex') },
    config.refreshSecret,
    { expiresIn },
  );
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function setAuthCookies(res, access, refresh, remember) {
  res.cookie('aurion_access', access, authCookieOptions(15 * 60 * 1000));
  res.cookie('aurion_refresh', refresh, authCookieOptions(remember ? 30 * 24 * 60 * 60 * 1000 : undefined));
}

export function clearAuthCookies(res) {
  const options = authCookieOptions();
  res.clearCookie('aurion_access', options);
  res.clearCookie('aurion_refresh', options);
}

export function oid(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  const value = new mongoose.Types.ObjectId(String(id));
  if (String(value) !== String(id)) return null;
  return value;
}

export function requireId(id, message = 'Not found') {
  const value = oid(id);
  if (!value) throw new ApiError(404, message);
  return value;
}

export function pageParams(query) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 20));
  return { page, limit, skip: (page - 1) * limit };
}

export function meta(page, limit, total) {
  return { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) };
}

export function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function searchRegex(value) {
  const term = String(value || '').trim();
  if (!term) return null;
  return new RegExp(escapeRegex(term), 'i');
}

export function csvCell(value) {
  const text = value == null ? '' : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(rows) {
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (char !== '\r') {
      cell += char;
    }
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((entry) => entry.some((value) => String(value).trim() !== ''));
}

export function sendCsv(res, filename, rows) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(`\uFEFF${toCsv(rows)}`);
}

export function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone || '',
    role: user.role,
    status: user.status,
    authProvider: user.authProvider,
    hasPassword: user.passwordHash != null ? Boolean(user.passwordHash) : user.authProvider !== 'google',
    business: user.business,
    preferences: user.preferences,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
  };
}

export function defaultBusiness(name) {
  return {
    name: `${name}'s Business`,
    email: '',
    phone: '',
    address: '',
    logoUrl: '',
    logoPublicId: '',
    currency: 'USD',
    currencySymbol: '$',
    taxRate: 0,
    taxName: 'Tax',
    invoicePrefix: 'INV',
  };
}

export function defaultPreferences() {
  return {
    theme: 'dark',
    notifications: { lowStock: true, sales: true, email: false },
  };
}

export async function recordAudit(req, entry) {
  try {
    await AuditLog.create({
      actor: entry.actor || req.user?._id || null,
      owner: entry.owner === undefined ? req.user?._id || null : entry.owner,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId || undefined,
      message: entry.message || '',
      ip: req.ip || '',
      userAgent: String(req.get?.('user-agent') || '').slice(0, 300),
      meta: entry.meta,
    });
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'audit_failed', action: entry.action, error: err.message }));
  }
}

export function stockStatus(product) {
  if (product.stockQty <= 0) return 'out';
  if (product.stockQty <= product.minStock) return 'low';
  return 'in';
}

export function productDto(product) {
  const category = product.category && product.category.name
    ? { id: product.category._id, name: product.category.name }
    : product.category
      ? { id: product.category }
      : null;
  const supplier = product.supplier && product.supplier.name
    ? { id: product.supplier._id, name: product.supplier.name }
    : product.supplier
      ? { id: product.supplier }
      : null;
  return {
    id: product._id,
    name: product.name,
    sku: product.sku,
    barcode: product.barcode || '',
    category,
    supplier,
    description: product.description || '',
    purchasePrice: product.purchasePrice,
    sellingPrice: product.sellingPrice,
    stockQty: product.stockQty,
    minStock: product.minStock,
    imageUrl: product.imageUrl || '',
    isActive: product.isActive,
    inventoryValue: roundMoney(product.stockQty * product.purchasePrice),
    stockStatus: stockStatus(product),
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}

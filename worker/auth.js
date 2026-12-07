import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import {
  HttpError,
  cookieHeader,
  id,
  now,
  parseCookies,
  publicUser,
  sha256,
  timingSafeEqual,
} from './lib.js';

function rounds(env) {
  const value = Number(env.BCRYPT_ROUNDS || 12);
  return Number.isInteger(value) && value >= 4 && value <= 12 ? value : 12;
}

function key(secret) {
  if (!secret) throw new HttpError(500, 'JWT secrets are not configured');
  return new TextEncoder().encode(secret);
}

export async function hashPassword(env, password) {
  return bcrypt.hash(password, rounds(env));
}

export async function checkPassword(password, hash) {
  if (!hash) {
    await bcrypt.hash(password, 4);
    return false;
  }
  return bcrypt.compare(password, hash);
}

export async function signToken(env, user, typ, expiresIn) {
  const secret = typ === 'refresh' ? env.JWT_REFRESH_SECRET : env.JWT_ACCESS_SECRET;
  return new SignJWT({ role: user.role, typ })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(key(secret));
}

export async function readToken(token, secret, typ) {
  try {
    const { payload } = await jwtVerify(token, key(secret));
    if (payload.typ !== typ || !payload.sub) return null;
    return payload;
  } catch (err) {
    console.error(JSON.stringify({ level: 'warn', msg: 'jwt_rejected', error: err.message }));
    return null;
  }
}

export async function userById(db, userId) {
  return db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
}

export async function issueSession(env, user, remember, secure) {
  const access = await signToken(env, user, 'access', '15m');
  const refresh = await signToken(env, user, 'refresh', remember ? '30d' : '12h');
  const expiresAt = new Date(Date.now() + (remember ? 30 : 0.5) * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare(
    'INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
  ).bind(id(), user.id, await sha256(refresh), expiresAt, now()).run();
  await env.DB.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').bind(now(), now(), user.id).run();
  const cookies = [
    cookieHeader('aurion_access', access, { maxAge: 15 * 60, secure }),
    cookieHeader('aurion_refresh', refresh, { maxAge: remember ? 30 * 24 * 60 * 60 : undefined, secure }),
  ];
  return cookies;
}

export function clearCookies(secure) {
  return [
    cookieHeader('aurion_access', '', { maxAge: 0, secure }),
    cookieHeader('aurion_refresh', '', { maxAge: 0, secure }),
  ];
}

export async function requireUser(request, env, role) {
  const jar = parseCookies(request);
  const header = request.headers.get('authorization') || '';
  const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  const token = jar.aurion_access || bearer;
  if (!token) throw new HttpError(401, 'Sign in required');
  const payload = await readToken(token, env.JWT_ACCESS_SECRET, 'access');
  if (!payload) throw new HttpError(401, 'Sign in required');
  const user = await userById(env.DB, payload.sub);
  if (!user) throw new HttpError(401, 'Sign in required');
  if (user.status !== 'active') throw new HttpError(403, 'This account is suspended');
  if (role && user.role !== role) throw new HttpError(403, 'You do not have access to this resource');
  return user;
}

export async function refreshSession(request, env) {
  const token = parseCookies(request).aurion_refresh;
  if (!token) throw new HttpError(401, 'Sign in required');
  const payload = await readToken(token, env.JWT_REFRESH_SECRET, 'refresh');
  if (!payload) throw new HttpError(401, 'Sign in required');
  const hash = await sha256(token);
  const saved = await env.DB.prepare(
    'SELECT * FROM refresh_tokens WHERE user_id = ? AND token_hash = ? AND expires_at > ?',
  ).bind(payload.sub, hash, now()).first();
  if (!saved) throw new HttpError(401, 'Sign in required');
  const user = await userById(env.DB, payload.sub);
  if (!user || user.status !== 'active') throw new HttpError(401, 'Sign in required');
  await env.DB.prepare('DELETE FROM refresh_tokens WHERE id = ? AND user_id = ?').bind(saved.id, user.id).run();
  const remember = new Date(saved.expires_at).getTime() - Date.now() > 24 * 60 * 60 * 1000;
  const cookies = await issueSession(env, user, remember, new URL(request.url).protocol === 'https:');
  return { user, cookies };
}

export function sessionUser(user) {
  return publicUser(user);
}

export async function audit(env, request, entry) {
  try {
    await env.DB.prepare(`
      INSERT INTO audit_logs (id, actor_id, owner_id, action, entity, entity_id, message, ip, user_agent, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      id(),
      entry.actorId || null,
      entry.ownerId || null,
      entry.action,
      entry.entity,
      entry.entityId || null,
      entry.message || '',
      request.headers.get('cf-connecting-ip') || '',
      (request.headers.get('user-agent') || '').slice(0, 300),
      now(),
    ).run();
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'audit_failed', error: err.message, action: entry.action }));
  }
}

export function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

export function validPassword(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 72 && /[A-Za-z]/.test(value) && /[0-9]/.test(value);
}

export function tokensMatch(left, right) {
  return timingSafeEqual(left, right);
}

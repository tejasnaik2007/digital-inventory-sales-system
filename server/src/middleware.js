import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { ApiError, errorBody } from './errors.js';
import { User } from './models.js';

export function validate(schema) {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const errors = parsed.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'body',
        message: issue.message,
      }));
      next(new ApiError(400, errors[0]?.message || 'Check the form and try again', errors, 'VALIDATION'));
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export async function requireAuth(req, _res, next) {
  try {
    const header = req.get('authorization') || '';
    const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
    const token = req.cookies?.aurion_access || bearer;
    if (!token) throw new ApiError(401, 'Sign in required');
    let payload;
    try {
      payload = jwt.verify(token, config.accessSecret);
    } catch {
      throw new ApiError(401, 'Sign in required');
    }
    if (payload.typ !== 'access') throw new ApiError(401, 'Sign in required');
    const user = await User.findById(payload.sub).select('+passwordHash');
    if (!user) throw new ApiError(401, 'Sign in required');
    if (user.status !== 'active') throw new ApiError(403, 'This account is suspended');
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      next(new ApiError(403, 'You do not have access to this resource'));
      return;
    }
    next();
  };
}

export function requireWriteHeader(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  if (req.get('x-aurion-request') === '1') {
    next();
    return;
  }
  next(new ApiError(403, 'Missing request verification header'));
}

function limiter(limit, windowMs) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => config.env === 'test',
    message: { success: false, message: 'Too many requests. Try again shortly.' },
  });
}

export const authLimiter = limiter(30, 15 * 60 * 1000);
export const apiLimiter = limiter(600, 15 * 60 * 1000);
export const contactLimiter = limiter(10, 60 * 60 * 1000);

export function notFound(_req, _res, next) {
  next(new ApiError(404, 'Not found'));
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof ApiError) {
    res.status(err.status).json(errorBody(err));
    return;
  }
  if (err?.code === 11000) {
    const field = Object.keys(err.keyPattern || {})[0] || 'value';
    res.status(409).json({ success: false, message: `That ${field} is already in use` });
    return;
  }
  if (err?.name === 'CastError') {
    res.status(404).json({ success: false, message: 'Not found' });
    return;
  }
  if (err?.name === 'MulterError') {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : 'Upload failed';
    res.status(400).json({ success: false, message });
    return;
  }
  console.error(JSON.stringify({ level: 'error', msg: err.message, name: err.name }));
  if (config.env !== 'production' && err.stack) console.error(err.stack);
  res.status(500).json({ success: false, message: 'Something went wrong' });
}

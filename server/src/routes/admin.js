import bcrypt from 'bcrypt';
import { Router } from 'express';
import mongoose from 'mongoose';
import { ApiError } from '../errors.js';
import {
  asyncHandler,
  clearAuthCookies,
  hashToken,
  publicUser,
  recordAudit,
  requireId,
  setAuthCookies,
  signAccess,
  signRefresh,
} from '../lib.js';
import { AuditLog, Category, Product, Sale, User } from '../models.js';
import { authLimiter, requireAuth, requireRole, validate } from '../middleware.js';
import { adminUserSchema, loginSchema } from '../schemas.js';

const router = Router();
const startedAt = new Date();

async function issueAdminSession(res, user, remember) {
  const access = signAccess(user);
  const refresh = signRefresh(user, remember ? '30d' : '12h');
  const tokens = (user.refreshTokens || []).filter((entry) => entry.expiresAt > new Date());
  tokens.push({
    hash: hashToken(refresh),
    expiresAt: new Date(Date.now() + (remember ? 30 : 0.5) * 24 * 60 * 60 * 1000),
  });
  user.refreshTokens = tokens.slice(-5);
  user.lastLoginAt = new Date();
  await user.save();
  setAuthCookies(res, access, refresh, remember);
}

router.post('/login', authLimiter, validate(loginSchema), asyncHandler(async (req, res) => {
  const user = await User.findOne({ email: req.body.email.toLowerCase() }).select('+passwordHash +refreshTokens');
  const match = user?.passwordHash ? await bcrypt.compare(req.body.password, user.passwordHash) : false;
  if (!user || !match || user.role !== 'admin') throw new ApiError(401, 'Invalid email or password');
  if (user.status !== 'active') throw new ApiError(403, 'This account is suspended');
  await issueAdminSession(res, user, Boolean(req.body.rememberMe));
  await recordAudit(req, { actor: user._id, owner: null, action: 'admin_login', entity: 'user', entityId: user._id, message: 'Admin signed in' });
  res.json({ success: true, data: publicUser(user) });
}));

router.use(requireAuth, requireRole('admin'));

router.post('/logout', asyncHandler(async (req, res) => {
  clearAuthCookies(res);
  res.json({ success: true, message: 'Signed out' });
}));

router.get('/me', (req, res) => {
  res.json({ success: true, data: publicUser(req.user) });
});

router.get('/stats', asyncHandler(async (req, res) => {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const start = new Date();
  start.setUTCDate(start.getUTCDate() - 13);
  start.setUTCHours(0, 0, 0, 0);
  const [registered, activeAccounts, recentlyActive, suspended, products, sales, signups] = await Promise.all([
    User.countDocuments({ role: 'owner' }),
    User.countDocuments({ role: 'owner', status: 'active' }),
    User.countDocuments({ role: 'owner', status: 'active', lastLoginAt: { $gte: since } }),
    User.countDocuments({ status: 'suspended' }),
    Product.countDocuments({ isActive: true }),
    Sale.aggregate([
      { $match: { status: 'completed' } },
      { $group: { _id: null, revenue: { $sum: '$total' }, count: { $sum: 1 } } },
    ]),
    User.aggregate([
      { $match: { role: 'owner', createdAt: { $gte: start } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
  ]);
  const activity = await AuditLog.find({}).sort({ createdAt: -1 }).limit(8).populate('actor', 'name email');
  res.json({
    success: true,
    data: {
      registeredUsers: registered,
      activeUsers: activeAccounts,
      recentlyActive,
      suspendedUsers: suspended,
      products,
      sales: sales[0]?.count || 0,
      revenue: sales[0]?.revenue || 0,
      signups: signups.map((row) => ({ label: row._id, count: row.count })),
      activity: activity.map((row) => ({
        id: row.id,
        action: row.action,
        message: row.message,
        actor: row.actor ? row.actor.email : '',
        createdAt: row.createdAt,
      })),
    },
  });
}));

router.get('/users', asyncHandler(async (req, res) => {
  const users = await User.find({}).sort({ createdAt: -1 }).limit(200);
  res.json({ success: true, data: users.map(publicUser) });
}));

router.patch('/users/:id', validate(adminUserSchema), asyncHandler(async (req, res) => {
  const user = await User.findById(requireId(req.params.id, 'User not found'));
  if (!user) throw new ApiError(404, 'User not found');
  const demotingAdmin = user.role === 'admin' && (req.body.role === 'owner' || req.body.status === 'suspended');
  if (demotingAdmin) {
    const others = await User.countDocuments({ role: 'admin', status: 'active', _id: { $ne: user._id } });
    if (!others) throw new ApiError(409, 'At least one active admin is required');
  }
  if (String(user._id) === String(req.user._id) && req.body.status === 'suspended') {
    throw new ApiError(409, 'You cannot suspend your own account');
  }
  if (req.body.status) user.status = req.body.status;
  if (req.body.role) user.role = req.body.role;
  await user.save();
  await recordAudit(req, {
    actor: req.user._id,
    owner: null,
    action: 'admin_user_update',
    entity: 'user',
    entityId: user._id,
    message: `Set ${user.email} role=${user.role} status=${user.status}`,
  });
  res.json({ success: true, data: publicUser(user) });
}));

router.get('/audit', asyncHandler(async (req, res) => {
  const rows = await AuditLog.find({}).sort({ createdAt: -1 }).limit(200).populate('actor', 'email');
  res.json({
    success: true,
    data: rows.map((row) => ({
      id: row.id,
      action: row.action,
      entity: row.entity,
      message: row.message,
      actor: row.actor?.email || '',
      ip: row.ip,
      createdAt: row.createdAt,
    })),
  });
}));

router.get('/categories', asyncHandler(async (req, res) => {
  const rows = await Category.find({}).sort({ createdAt: -1 }).limit(300).populate('owner', 'email');
  res.json({
    success: true,
    data: rows.map((row) => ({
      id: row.id,
      name: row.name,
      isActive: row.isActive,
      owner: row.owner ? { id: row.owner._id, email: row.owner.email } : null,
    })),
  });
}));

router.patch('/categories/:id', asyncHandler(async (req, res) => {
  if (typeof req.body.isActive !== 'boolean') throw new ApiError(400, 'isActive must be true or false');
  const row = await Category.findByIdAndUpdate(
    requireId(req.params.id, 'Category not found'),
    { isActive: req.body.isActive },
    { returnDocument: 'after' },
  );
  if (!row) throw new ApiError(404, 'Category not found');
  await recordAudit(req, { actor: req.user._id, owner: null, action: 'moderate_category', entity: 'category', entityId: row._id, message: `${row.name} active=${row.isActive}` });
  res.json({ success: true, data: { id: row.id, name: row.name, isActive: row.isActive } });
}));

router.get('/monitoring', asyncHandler(async (_req, res) => {
  const started = Date.now();
  let database = 'disconnected';
  let pingMs = null;
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.db.admin().ping();
    database = 'connected';
    pingMs = Date.now() - started;
  }
  const memory = process.memoryUsage();
  res.json({
    success: true,
    data: {
      status: database === 'connected' ? 'ok' : 'degraded',
      startedAt,
      uptimeSeconds: Math.round(process.uptime()),
      node: process.version,
      database: { status: database, pingMs },
      memory: {
        rss: memory.rss,
        heapUsed: memory.heapUsed,
        heapTotal: memory.heapTotal,
      },
    },
  });
}));

export default router;

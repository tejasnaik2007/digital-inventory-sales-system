import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcrypt';
import { OAuth2Client } from 'google-auth-library';
import { config } from '../config.js';
import { ApiError } from '../errors.js';
import {
  asyncHandler,
  clearAuthCookies,
  defaultBusiness,
  defaultPreferences,
  hashToken,
  publicUser,
  recordAudit,
  setAuthCookies,
  signAccess,
  signRefresh,
} from '../lib.js';
import { PasswordReset, User } from '../models.js';
import { authLimiter, requireAuth, validate } from '../middleware.js';
import { sendMail } from '../mailer.js';
import { forgotSchema, loginSchema, registerSchema, resetSchema } from '../schemas.js';

const router = Router();
const ROUNDS = 12;
let googleVerifier = null;

export function setGoogleVerifier(fn) {
  googleVerifier = fn;
}

function googleConfigured() {
  return Boolean(config.google.clientId && config.google.clientSecret);
}

function googleClient() {
  return new OAuth2Client(config.google.clientId, config.google.clientSecret, config.google.callbackUrl);
}

async function verifyGoogleCode(code) {
  if (googleVerifier) return googleVerifier(code);
  if (!googleConfigured()) throw new ApiError(503, 'Google sign-in is not configured');
  const client = googleClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.id_token) throw new ApiError(401, 'Google did not return an identity token');
  const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: config.google.clientId });
  const profile = ticket.getPayload();
  if (!profile?.email || profile.email_verified !== true) {
    throw new ApiError(401, 'Google account email is not verified');
  }
  return {
    sub: profile.sub,
    email: profile.email.toLowerCase(),
    name: profile.name || profile.email.split('@')[0],
  };
}

export async function linkGoogleUser(profile) {
  let user = await User.findOne({ googleId: profile.sub }).select('+passwordHash +refreshTokens');
  if (user) return user;
  user = await User.findOne({ email: profile.email }).select('+passwordHash +refreshTokens');
  if (user) {
    if (user.googleId && user.googleId !== profile.sub) {
      throw new ApiError(409, 'This email is linked to a different Google account');
    }
    user.googleId = profile.sub;
    user.authProvider = user.passwordHash ? 'both' : 'google';
    await user.save();
    return user;
  }
  return User.create({
    name: profile.name.slice(0, 80),
    email: profile.email,
    phone: '',
    role: 'owner',
    status: 'active',
    googleId: profile.sub,
    authProvider: 'google',
    business: defaultBusiness(profile.name.slice(0, 80)),
    preferences: defaultPreferences(),
  });
}

async function issueSession(res, user, remember) {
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

let dummyHash;
async function burnPasswordTime(password) {
  if (!dummyHash) dummyHash = await bcrypt.hash('aurion-not-a-real-password', ROUNDS);
  await bcrypt.compare(password, dummyHash);
}

async function authenticate(email, password) {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash +refreshTokens');
  if (!user || !user.passwordHash) {
    await burnPasswordTime(password);
    return null;
  }
  const match = await bcrypt.compare(password, user.passwordHash);
  if (!match) return null;
  return user;
}

router.get('/config', (_req, res) => {
  res.json({ success: true, data: { googleEnabled: googleConfigured() } });
});

router.post('/register', authLimiter, validate(registerSchema), asyncHandler(async (req, res) => {
  const email = req.body.email.toLowerCase();
  const existing = await User.findOne({ email });
  if (existing) throw new ApiError(409, 'An account with this email already exists');
  const user = await User.create({
    name: req.body.name,
    email,
    phone: req.body.phone,
    passwordHash: await bcrypt.hash(req.body.password, ROUNDS),
    role: 'owner',
    status: 'active',
    authProvider: 'password',
    business: { ...defaultBusiness(req.body.name), phone: req.body.phone },
    preferences: defaultPreferences(),
    refreshTokens: [],
  });
  const sessionUser = await User.findById(user._id).select('+passwordHash +refreshTokens');
  await issueSession(res, sessionUser, true);
  await recordAudit(req, { actor: user._id, owner: user._id, action: 'register', entity: 'user', entityId: user._id, message: 'Account created' });
  res.status(201).json({ success: true, data: publicUser(sessionUser) });
}));

router.post('/login', authLimiter, validate(loginSchema), asyncHandler(async (req, res) => {
  const user = await authenticate(req.body.email, req.body.password);
  if (!user) throw new ApiError(401, 'Invalid email or password');
  if (user.status !== 'active') throw new ApiError(403, 'This account is suspended');
  if (user.role === 'admin') throw new ApiError(403, 'Use the admin sign-in page');
  await issueSession(res, user, Boolean(req.body.rememberMe));
  await recordAudit(req, { actor: user._id, owner: user._id, action: 'login', entity: 'user', entityId: user._id, message: 'Signed in' });
  res.json({ success: true, data: publicUser(user) });
}));

router.post('/logout', asyncHandler(async (req, res) => {
  const token = req.cookies?.aurion_refresh;
  if (token) {
    try {
      const payload = (await import('jsonwebtoken')).default.verify(token, config.refreshSecret);
      const user = await User.findById(payload.sub).select('+refreshTokens');
      if (user) {
        user.refreshTokens = (user.refreshTokens || []).filter((entry) => entry.hash !== hashToken(token));
        await user.save();
        await recordAudit(req, { actor: user._id, owner: user.role === 'admin' ? null : user._id, action: 'logout', entity: 'user', entityId: user._id, message: 'Signed out' });
      }
    } catch (err) {
      console.error(JSON.stringify({ level: 'warn', msg: 'logout_token_skipped', error: err.message }));
    }
  }
  clearAuthCookies(res);
  res.json({ success: true, message: 'Signed out' });
}));

router.post('/refresh', asyncHandler(async (req, res) => {
  const token = req.cookies?.aurion_refresh;
  if (!token) throw new ApiError(401, 'Sign in required');
  let payload;
  try {
    payload = (await import('jsonwebtoken')).default.verify(token, config.refreshSecret);
  } catch {
    clearAuthCookies(res);
    throw new ApiError(401, 'Sign in required');
  }
  if (payload.typ !== 'refresh') throw new ApiError(401, 'Sign in required');
  const user = await User.findById(payload.sub).select('+passwordHash +refreshTokens');
  if (!user || user.status !== 'active') {
    clearAuthCookies(res);
    throw new ApiError(401, 'Sign in required');
  }
  const hash = hashToken(token);
  const known = (user.refreshTokens || []).find((entry) => entry.hash === hash && entry.expiresAt > new Date());
  if (!known) {
    clearAuthCookies(res);
    throw new ApiError(401, 'Sign in required');
  }
  user.refreshTokens = user.refreshTokens.filter((entry) => entry.hash !== hash);
  const remember = known.expiresAt.getTime() - Date.now() > 24 * 60 * 60 * 1000;
  await issueSession(res, user, remember);
  res.json({ success: true, data: publicUser(user) });
}));

router.get('/me', requireAuth, (req, res) => {
  res.json({ success: true, data: publicUser(req.user) });
});

router.post('/forgot-password', authLimiter, validate(forgotSchema), asyncHandler(async (req, res) => {
  const generic = { success: true, message: 'If an account exists for that email, a reset link is on its way.' };
  if (!config.smtp.host && config.env !== 'test' && !googleVerifier) {
    const { mailConfigured } = await import('../mailer.js');
    if (!mailConfigured()) throw new ApiError(503, 'Password reset email is not configured');
  }
  const user = await User.findOne({ email: req.body.email.toLowerCase(), status: 'active' });
  if (!user) {
    res.json(generic);
    return;
  }
  const raw = crypto.randomBytes(32).toString('hex');
  await PasswordReset.deleteMany({ user: user._id, usedAt: null });
  const reset = await PasswordReset.create({
    user: user._id,
    tokenHash: hashToken(raw),
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
  });
  const link = `${config.clientUrl}/reset-password?token=${raw}`;
  try {
    await sendMail({
      to: user.email,
      subject: 'Reset your Aurion password',
      text: `Reset your password (this link expires in 30 minutes): ${link}`,
      html: `<p>Reset your Aurion password. This link expires in 30 minutes.</p><p><a href="${link}">${link}</a></p>`,
    });
  } catch (err) {
    await PasswordReset.deleteOne({ _id: reset._id });
    console.error(JSON.stringify({ level: 'error', msg: 'reset_email_failed', error: err.message }));
  }
  res.json(generic);
}));

router.post('/reset-password', authLimiter, validate(resetSchema), asyncHandler(async (req, res) => {
  const reset = await PasswordReset.findOne({
    tokenHash: hashToken(req.body.token),
    usedAt: null,
    expiresAt: { $gt: new Date() },
  });
  if (!reset) throw new ApiError(400, 'This reset link is invalid or has expired');
  const user = await User.findById(reset.user).select('+passwordHash +refreshTokens');
  if (!user || user.status !== 'active') throw new ApiError(400, 'This reset link is invalid or has expired');
  user.passwordHash = await bcrypt.hash(req.body.password, ROUNDS);
  user.authProvider = user.googleId ? 'both' : 'password';
  user.refreshTokens = [];
  reset.usedAt = new Date();
  await user.save();
  await reset.save();
  await recordAudit(req, { actor: user._id, owner: user.role === 'admin' ? null : user._id, action: 'password_reset', entity: 'user', entityId: user._id, message: 'Password reset' });
  res.json({ success: true, message: 'Password updated. You can sign in now.' });
}));

router.get('/google', asyncHandler(async (req, res) => {
  if (!googleConfigured() && !googleVerifier) {
    res.redirect(`${config.clientUrl}/login?error=google_not_configured`);
    return;
  }
  const state = crypto.randomBytes(24).toString('hex');
  res.cookie('aurion_oauth_state', state, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: 10 * 60 * 1000,
  });
  const url = googleClient().generateAuthUrl({
    access_type: 'online',
    scope: ['openid', 'email', 'profile'],
    prompt: 'select_account',
    state,
  });
  res.redirect(url);
}));

router.get('/google/callback', asyncHandler(async (req, res) => {
  const fail = (code) => res.redirect(`${config.clientUrl}/login?error=${code}`);
  if (req.query.error) {
    fail('google_denied');
    return;
  }
  const state = String(req.query.state || '');
  const saved = String(req.cookies?.aurion_oauth_state || '');
  res.clearCookie('aurion_oauth_state', { path: '/' });
  const stateOk = state && saved && state.length === saved.length
    && crypto.timingSafeEqual(Buffer.from(state), Buffer.from(saved));
  if (!stateOk) {
    fail('google_state');
    return;
  }
  try {
    const profile = await verifyGoogleCode(String(req.query.code || ''));
    const user = await linkGoogleUser(profile);
    if (user.status !== 'active') {
      fail('account_suspended');
      return;
    }
    const sessionUser = await User.findById(user._id).select('+passwordHash +refreshTokens');
    await issueSession(res, sessionUser, true);
    const next = sessionUser.role === 'admin' ? '/admin' : '/dashboard';
    await recordAudit(req, {
      actor: sessionUser._id,
      owner: sessionUser.role === 'admin' ? null : sessionUser._id,
      action: 'google_login',
      entity: 'user',
      entityId: sessionUser._id,
      message: 'Signed in with Google',
    });
    res.redirect(`${config.clientUrl}/auth/callback?next=${encodeURIComponent(next)}`);
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'google_callback_failed', error: err.message }));
    fail(err instanceof ApiError && err.status === 409 ? 'google_link' : 'google_failed');
  }
}));

export default router;

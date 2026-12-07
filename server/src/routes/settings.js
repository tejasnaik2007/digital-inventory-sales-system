import bcrypt from 'bcrypt';
import { Router } from 'express';
import { ApiError } from '../errors.js';
import { asyncHandler, publicUser, recordAudit } from '../lib.js';
import { User } from '../models.js';
import { requireAuth, requireRole, validate } from '../middleware.js';
import { businessSchema, passwordSchema, preferencesSchema, profileSchema } from '../schemas.js';
import { deleteImage, imageUpload, uploadImage } from '../uploads.js';

const router = Router();
router.use(requireAuth, requireRole('owner'));

router.get('/', (req, res) => {
  res.json({ success: true, data: publicUser(req.user) });
});

router.put('/profile', validate(profileSchema), asyncHandler(async (req, res) => {
  const email = req.body.email.toLowerCase();
  const clash = await User.findOne({ email, _id: { $ne: req.user._id } });
  if (clash) throw new ApiError(409, 'An account with this email already exists');
  req.user.name = req.body.name;
  req.user.phone = req.body.phone;
  req.user.email = email;
  await req.user.save();
  await recordAudit(req, { action: 'update', entity: 'profile', message: 'Profile updated' });
  res.json({ success: true, data: publicUser(req.user) });
}));

router.put('/password', validate(passwordSchema), asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+passwordHash +refreshTokens');
  if (user.passwordHash) {
    const match = await bcrypt.compare(req.body.currentPassword || '', user.passwordHash);
    if (!match) throw new ApiError(400, 'Current password is incorrect');
  }
  user.passwordHash = await bcrypt.hash(req.body.password, 12);
  user.authProvider = user.googleId ? 'both' : 'password';
  user.refreshTokens = [];
  await user.save();
  await recordAudit(req, { action: 'password_change', entity: 'user', entityId: user._id, message: 'Password changed' });
  res.json({ success: true, message: 'Password updated. Sign in again on other devices.' });
}));

router.put('/business', validate(businessSchema), asyncHandler(async (req, res) => {
  req.user.business = {
    ...req.user.business.toObject(),
    ...req.body,
    currency: req.body.currency.toUpperCase(),
    invoicePrefix: req.body.invoicePrefix.toUpperCase(),
    logoUrl: req.user.business.logoUrl,
    logoPublicId: req.user.business.logoPublicId,
  };
  await req.user.save();
  await recordAudit(req, { action: 'update', entity: 'business', message: 'Business settings updated' });
  res.json({ success: true, data: publicUser(req.user) });
}));

router.put('/preferences', validate(preferencesSchema), asyncHandler(async (req, res) => {
  req.user.preferences = req.body;
  await req.user.save();
  res.json({ success: true, data: publicUser(req.user) });
}));

router.post('/logo', imageUpload.single('image'), asyncHandler(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'Choose an image');
  const uploaded = await uploadImage(req.file.buffer, `logos/${req.user.id}`);
  const previous = req.user.business.logoPublicId;
  req.user.business.logoUrl = uploaded.url;
  req.user.business.logoPublicId = uploaded.publicId;
  req.user.markModified('business');
  await req.user.save();
  if (previous && previous !== uploaded.publicId) await deleteImage(previous);
  res.json({ success: true, data: { logoUrl: uploaded.url } });
}));

router.delete('/logo', asyncHandler(async (req, res) => {
  await deleteImage(req.user.business.logoPublicId);
  req.user.business.logoUrl = '';
  req.user.business.logoPublicId = '';
  req.user.markModified('business');
  await req.user.save();
  res.json({ success: true, message: 'Logo removed' });
}));

export default router;

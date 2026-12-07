import bcrypt from 'bcrypt';
import { connectDb } from '../db.js';
import { ensureReady, User } from '../models.js';
import { defaultBusiness, defaultPreferences } from '../lib.js';

const email = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
const password = process.env.ADMIN_PASSWORD || '';
const name = process.env.ADMIN_NAME || 'Aurion Admin';
const phone = process.env.ADMIN_PHONE || '+10000000000';

if (!email || !password) {
  console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD');
  process.exit(1);
}

await connectDb();
await ensureReady();
const existing = await User.findOne({ email });
if (existing) {
  if (existing.role !== 'admin') {
    console.error(`Refusing to overwrite ${email} because it is not an admin account`);
    process.exit(1);
  }
  console.log(`Admin already exists: ${email}`);
  process.exit(0);
}

await User.create({
  name,
  email,
  phone,
  passwordHash: await bcrypt.hash(password, 12),
  role: 'admin',
  status: 'active',
  authProvider: 'password',
  business: { ...defaultBusiness('Aurion'), name: 'Aurion Platform' },
  preferences: defaultPreferences(),
});
console.log(`Admin created: ${email}`);
process.exit(0);

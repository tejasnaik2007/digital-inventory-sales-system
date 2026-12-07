import { z } from 'zod';

const email = z.string().trim().min(3).max(200).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email');
const password = z.string().min(8).max(72).regex(/[A-Za-z]/, 'Use at least one letter').regex(/[0-9]/, 'Use at least one number');
const phone = z.string().trim().min(7).max(20).regex(/^[0-9+().\-\s]+$/, 'Enter a valid phone number');

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email,
  phone,
  password,
  confirmPassword: z.string().min(8).max(72),
}).refine((body) => body.password === body.confirmPassword, {
  path: ['confirmPassword'],
  message: 'Passwords do not match',
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(72),
  rememberMe: z.boolean().optional().default(false),
});

export const forgotSchema = z.object({ email });

export const resetSchema = z.object({
  token: z.string().trim().min(20).max(200),
  password,
  confirmPassword: z.string().min(8).max(72),
}).refine((body) => body.password === body.confirmPassword, {
  path: ['confirmPassword'],
  message: 'Passwords do not match',
});

export const categorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(400).optional().default(''),
});

const money = z.coerce.number().min(0).max(1_000_000_000);
const qty = z.coerce.number().int().min(0).max(1_000_000_000);

export const productSchema = z.object({
  name: z.string().trim().min(1).max(160),
  sku: z.string().trim().max(64).optional().default(''),
  barcode: z.string().trim().max(64).optional().default(''),
  categoryId: z.string().trim().optional().nullable(),
  supplierId: z.string().trim().optional().nullable(),
  description: z.string().trim().max(4000).optional().default(''),
  purchasePrice: money,
  sellingPrice: money,
  stockQty: qty.optional().default(0),
  minStock: qty.optional().default(0),
});

export const productUpdateSchema = productSchema.omit({ stockQty: true });

export const adjustSchema = z.object({
  mode: z.enum(['increase', 'decrease', 'set']),
  quantity: z.coerce.number().int().min(0).max(1_000_000_000),
  reason: z.string().trim().min(2).max(400),
});

export const partySchema = z.object({
  name: z.string().trim().min(1).max(120),
  company: z.string().trim().max(120).optional().default(''),
  email: z.string().trim().max(200).optional().default(''),
  phone: z.string().trim().max(20).optional().default(''),
  address: z.string().trim().max(400).optional().default(''),
  notes: z.string().trim().max(2000).optional().default(''),
});

export const saleSchema = z.object({
  customerId: z.string().trim().optional().nullable(),
  items: z.array(z.object({
    productId: z.string().trim().min(1),
    qty: z.coerce.number().int().positive().max(100000),
  })).min(1).max(100),
  discountType: z.enum(['fixed', 'percent']).optional().default('fixed'),
  discountValue: z.coerce.number().min(0).max(1_000_000).optional().default(0),
  taxRate: z.coerce.number().min(0).max(100).optional().default(0),
  paymentMethod: z.enum(['cash', 'card', 'transfer', 'upi', 'other']),
  paymentStatus: z.enum(['paid', 'partial', 'unpaid']),
  amountPaid: z.coerce.number().min(0).optional(),
  notes: z.string().trim().max(2000).optional().default(''),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

export const purchaseSchema = z.object({
  supplierId: z.string().trim().min(1),
  items: z.array(z.object({
    productId: z.string().trim().min(1),
    qty: z.coerce.number().int().positive().max(100000),
    cost: z.coerce.number().min(0).max(1_000_000_000).optional(),
  })).min(1).max(100),
  notes: z.string().trim().max(2000).optional().default(''),
  receiveNow: z.boolean().optional().default(false),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

export const profileSchema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: phone,
  email,
});

export const passwordSchema = z.object({
  currentPassword: z.string().max(72).optional().default(''),
  password,
  confirmPassword: z.string().min(8).max(72),
}).refine((body) => body.password === body.confirmPassword, {
  path: ['confirmPassword'],
  message: 'Passwords do not match',
});

export const businessSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().max(200).optional().default(''),
  phone: z.string().trim().max(20).optional().default(''),
  address: z.string().trim().max(400).optional().default(''),
  currency: z.string().trim().min(3).max(3),
  currencySymbol: z.string().trim().min(1).max(4),
  taxRate: z.coerce.number().min(0).max(100),
  taxName: z.string().trim().min(1).max(40),
  invoicePrefix: z.string().trim().min(1).max(8),
});

export const preferencesSchema = z.object({
  theme: z.enum(['dark', 'light']),
  notifications: z.object({
    lowStock: z.boolean(),
    sales: z.boolean(),
    email: z.boolean(),
  }),
});

export const contactSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email,
  company: z.string().trim().max(120).optional().default(''),
  message: z.string().trim().min(10).max(4000),
});

export const adminUserSchema = z.object({
  status: z.enum(['active', 'suspended']).optional(),
  role: z.enum(['owner', 'admin']).optional(),
});

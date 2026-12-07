import mongoose from 'mongoose';

const { Schema } = mongoose;

const businessSchema = new Schema({
  name: { type: String, default: '', trim: true },
  email: { type: String, default: '', trim: true },
  phone: { type: String, default: '', trim: true },
  address: { type: String, default: '', trim: true },
  logoUrl: { type: String, default: '' },
  logoPublicId: { type: String, default: '' },
  currency: { type: String, default: 'USD', uppercase: true, trim: true },
  currencySymbol: { type: String, default: '$', trim: true },
  taxRate: { type: Number, default: 0, min: 0, max: 100 },
  taxName: { type: String, default: 'Tax', trim: true },
  invoicePrefix: { type: String, default: 'INV', trim: true, uppercase: true },
}, { _id: false });

const preferencesSchema = new Schema({
  theme: { type: String, enum: ['dark', 'light'], default: 'dark' },
  notifications: {
    lowStock: { type: Boolean, default: true },
    sales: { type: Boolean, default: true },
    email: { type: Boolean, default: false },
  },
}, { _id: false });

const userSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, default: '', trim: true, maxlength: 20 },
  passwordHash: { type: String, select: false },
  role: { type: String, enum: ['owner', 'admin'], default: 'owner', index: true },
  status: { type: String, enum: ['active', 'suspended'], default: 'active', index: true },
  googleId: { type: String },
  authProvider: { type: String, enum: ['password', 'google', 'both'], default: 'password' },
  refreshTokens: {
    type: [{
      hash: { type: String, required: true },
      expiresAt: { type: Date, required: true },
    }],
    select: false,
    default: [],
  },
  business: { type: businessSchema, default: () => ({}) },
  preferences: { type: preferencesSchema, default: () => ({}) },
  lastLoginAt: { type: Date },
}, { timestamps: true });

userSchema.index({ googleId: 1 }, { unique: true, sparse: true });

const categorySchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, default: '', trim: true, maxlength: 400 },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });
categorySchema.index({ owner: 1, name: 1 }, { unique: true });

const supplierSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  company: { type: String, default: '', trim: true, maxlength: 120 },
  email: { type: String, default: '', trim: true, lowercase: true },
  phone: { type: String, default: '', trim: true },
  address: { type: String, default: '', trim: true },
  notes: { type: String, default: '', trim: true, maxlength: 2000 },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });
supplierSchema.index({ owner: 1, name: 1 });

const customerSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, default: '', trim: true, lowercase: true },
  phone: { type: String, default: '', trim: true },
  address: { type: String, default: '', trim: true },
  notes: { type: String, default: '', trim: true, maxlength: 2000 },
  isActive: { type: Boolean, default: true },
  deletedAt: { type: Date },
}, { timestamps: true });
customerSchema.index({ owner: 1, name: 1 });
customerSchema.index({ owner: 1, email: 1 });

const productSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 160 },
  sku: { type: String, required: true, trim: true, uppercase: true, maxlength: 64 },
  barcode: { type: String, default: '', trim: true, maxlength: 64 },
  category: { type: Schema.Types.ObjectId, ref: 'Category' },
  supplier: { type: Schema.Types.ObjectId, ref: 'Supplier' },
  description: { type: String, default: '', trim: true, maxlength: 4000 },
  purchasePrice: { type: Number, required: true, min: 0 },
  sellingPrice: { type: Number, required: true, min: 0 },
  stockQty: { type: Number, required: true, default: 0, min: 0 },
  minStock: { type: Number, required: true, default: 0, min: 0 },
  imageUrl: { type: String, default: '' },
  imagePublicId: { type: String, default: '' },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });
productSchema.index({ owner: 1, sku: 1 }, { unique: true });
productSchema.index(
  { owner: 1, barcode: 1 },
  { unique: true, partialFilterExpression: { barcode: { $type: 'string', $gt: '' } } },
);
productSchema.index({ owner: 1, name: 1 });
productSchema.index({ owner: 1, category: 1 });
productSchema.index({ owner: 1, isActive: 1, stockQty: 1 });

const saleItemSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  sale: { type: Schema.Types.ObjectId, ref: 'Sale', required: true, index: true },
  product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  name: { type: String, required: true },
  sku: { type: String, required: true },
  qty: { type: Number, required: true, min: 1 },
  price: { type: Number, required: true, min: 0 },
  cost: { type: Number, required: true, min: 0 },
  total: { type: Number, required: true, min: 0 },
}, { timestamps: true });

const saleSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  reference: { type: String, required: true },
  customer: { type: Schema.Types.ObjectId, ref: 'Customer' },
  subtotal: { type: Number, required: true, min: 0 },
  discountType: { type: String, enum: ['fixed', 'percent'], default: 'fixed' },
  discountValue: { type: Number, default: 0, min: 0 },
  discountAmount: { type: Number, default: 0, min: 0 },
  taxRate: { type: Number, default: 0, min: 0 },
  taxAmount: { type: Number, default: 0, min: 0 },
  total: { type: Number, required: true, min: 0 },
  amountPaid: { type: Number, default: 0, min: 0 },
  paymentMethod: { type: String, enum: ['cash', 'card', 'transfer', 'upi', 'other'], required: true },
  paymentStatus: { type: String, enum: ['paid', 'partial', 'unpaid', 'refunded'], required: true },
  status: { type: String, enum: ['completed', 'cancelled'], default: 'completed', index: true },
  notes: { type: String, default: '', maxlength: 2000 },
  idempotencyKey: { type: String },
  soldAt: { type: Date, required: true, index: true },
  cancelledAt: { type: Date },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });
saleSchema.index({ owner: 1, reference: 1 }, { unique: true });
saleSchema.index(
  { owner: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
saleSchema.index({ owner: 1, soldAt: -1 });
saleSchema.index({ owner: 1, customer: 1 });
saleSchema.index({ owner: 1, status: 1, soldAt: -1 });

const purchaseItemSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  purchase: { type: Schema.Types.ObjectId, ref: 'Purchase', required: true, index: true },
  product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  name: { type: String, required: true },
  sku: { type: String, required: true },
  qty: { type: Number, required: true, min: 1 },
  cost: { type: Number, required: true, min: 0 },
  total: { type: Number, required: true, min: 0 },
}, { timestamps: true });

const purchaseSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  reference: { type: String, required: true },
  supplier: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
  subtotal: { type: Number, required: true, min: 0 },
  total: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ['ordered', 'received', 'cancelled'], default: 'ordered', index: true },
  notes: { type: String, default: '', maxlength: 2000 },
  idempotencyKey: { type: String },
  orderedAt: { type: Date, required: true },
  receivedAt: { type: Date },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });
purchaseSchema.index({ owner: 1, reference: 1 }, { unique: true });
purchaseSchema.index(
  { owner: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
purchaseSchema.index({ owner: 1, orderedAt: -1 });
purchaseSchema.index({ owner: 1, supplier: 1 });

const inventoryTransactionSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  product: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  type: {
    type: String,
    enum: ['opening', 'sale', 'sale_cancel', 'purchase', 'adjustment', 'import'],
    required: true,
  },
  quantityChange: { type: Number, required: true },
  stockAfter: { type: Number, required: true, min: 0 },
  reason: { type: String, default: '', maxlength: 400 },
  referenceType: { type: String, default: '' },
  referenceId: { type: Schema.Types.ObjectId },
  actor: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });
inventoryTransactionSchema.index({ owner: 1, createdAt: -1 });
inventoryTransactionSchema.index({ owner: 1, product: 1, createdAt: -1 });

const notificationSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, required: true },
  title: { type: String, required: true },
  body: { type: String, default: '' },
  read: { type: Boolean, default: false, index: true },
  link: { type: String, default: '' },
  meta: { type: Schema.Types.Mixed },
}, { timestamps: true });

const auditLogSchema = new Schema({
  actor: { type: Schema.Types.ObjectId, ref: 'User' },
  owner: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  action: { type: String, required: true },
  entity: { type: String, required: true },
  entityId: { type: Schema.Types.ObjectId },
  message: { type: String, default: '' },
  ip: { type: String, default: '' },
  userAgent: { type: String, default: '' },
  meta: { type: Schema.Types.Mixed },
}, { timestamps: true });
auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ owner: 1, createdAt: -1 });

const passwordResetSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date },
}, { timestamps: true });

const counterSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  key: { type: String, required: true },
  seq: { type: Number, default: 0 },
}, { timestamps: true });
counterSchema.index({ owner: 1, key: 1 }, { unique: true });

const inquirySchema = new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  company: { type: String, default: '', trim: true },
  message: { type: String, required: true, trim: true, maxlength: 4000 },
}, { timestamps: true });

export const User = mongoose.model('User', userSchema);
export const Category = mongoose.model('Category', categorySchema);
export const Supplier = mongoose.model('Supplier', supplierSchema);
export const Customer = mongoose.model('Customer', customerSchema);
export const Product = mongoose.model('Product', productSchema);
export const SaleItem = mongoose.model('SaleItem', saleItemSchema);
export const Sale = mongoose.model('Sale', saleSchema);
export const PurchaseItem = mongoose.model('PurchaseItem', purchaseItemSchema);
export const Purchase = mongoose.model('Purchase', purchaseSchema);
export const InventoryTransaction = mongoose.model('InventoryTransaction', inventoryTransactionSchema);
export const Notification = mongoose.model('Notification', notificationSchema);
export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
export const PasswordReset = mongoose.model('PasswordReset', passwordResetSchema);
export const Counter = mongoose.model('Counter', counterSchema);
export const Inquiry = mongoose.model('Inquiry', inquirySchema);

export async function ensureReady() {
  const models = Object.values(mongoose.models);
  for (const model of models) {
    const name = model.collection.collectionName;
    const exists = await mongoose.connection.db.listCollections({ name }).hasNext();
    if (!exists) await model.createCollection();
  }
  await Promise.all(models.map((model) => model.syncIndexes()));
}

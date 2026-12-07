import dotenv from 'dotenv';

dotenv.config();

function list(name, fallback) {
  return (process.env[name] || fallback)
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

export const config = {
  get env() {
    return process.env.NODE_ENV || 'development';
  },
  get port() {
    return Number(process.env.PORT || 4000);
  },
  get mongoUri() {
    return process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/aurion';
  },
  get accessSecret() {
    return process.env.JWT_ACCESS_SECRET || 'dev-access-secret-change-me-32chars';
  },
  get refreshSecret() {
    return process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-change-me-32chars';
  },
  get clientOrigins() {
    return list('CLIENT_URL', 'http://localhost:5173');
  },
  get clientUrl() {
    return this.clientOrigins[0];
  },
  get cookieSameSite() {
    return (process.env.COOKIE_SAMESITE || (this.env === 'production' ? 'none' : 'lax')).toLowerCase();
  },
  get cookieSecure() {
    return process.env.COOKIE_SECURE === 'true' || this.cookieSameSite === 'none';
  },
  get google() {
    return {
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
      callbackUrl: process.env.GOOGLE_CALLBACK_URL || 'http://localhost:4000/api/auth/google/callback',
    };
  },
  get smtp() {
    return {
      host: process.env.SMTP_HOST || '',
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || '',
      from: process.env.SMTP_FROM || 'Aurion <no-reply@localhost>',
    };
  },
  get contactTo() {
    return process.env.CONTACT_TO || process.env.SMTP_FROM || '';
  },
  get cloudinary() {
    return {
      cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
      apiKey: process.env.CLOUDINARY_API_KEY || '',
      apiSecret: process.env.CLOUDINARY_API_SECRET || '',
      folder: process.env.CLOUDINARY_FOLDER || 'aurion',
    };
  },
};

export function assertProductionConfig() {
  if (config.env !== 'production') return;
  const required = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'MONGODB_URI', 'CLIENT_URL'];
  for (const key of required) {
    const value = process.env[key] || '';
    if (!value || value.includes('change-me')) {
      throw new Error(`Refusing to start: set a production value for ${key}`);
    }
  }
}

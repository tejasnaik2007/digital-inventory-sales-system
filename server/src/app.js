import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { config } from './config.js';
import { ApiError } from './errors.js';
import { asyncHandler } from './lib.js';
import { apiLimiter, contactLimiter, errorHandler, notFound, requireWriteHeader } from './middleware.js';
import { Inquiry } from './models.js';
import { sendMail } from './mailer.js';
import adminRoutes from './routes/admin.js';
import authRoutes from './routes/auth.js';
import catalogRoutes from './routes/catalog.js';
import commerceRoutes from './routes/commerce.js';
import insightsRoutes from './routes/insights.js';
import partiesRoutes from './routes/parties.js';
import settingsRoutes from './routes/settings.js';
import { contactSchema } from './schemas.js';
import { validate } from './middleware.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: config.env === 'production',
    strictTransportSecurity: config.env === 'production',
  }));
  app.use(compression());
  app.use(cors({
    origin(origin, callback) {
      if (!origin || config.clientOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new ApiError(403, 'Origin not allowed'));
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Aurion-Request'],
    exposedHeaders: ['Content-Disposition'],
    maxAge: 86400,
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(requireWriteHeader);
  app.use('/api', apiLimiter);

  app.get('/api/health', asyncHandler(async (_req, res) => {
    const connected = mongoose.connection.readyState === 1;
    if (connected) await mongoose.connection.db.admin().command({ ping: 1 });
    const body = {
      success: true,
      data: {
        status: connected ? 'ok' : 'degraded',
        uptimeSeconds: Math.round(process.uptime()),
        database: connected ? 'connected' : 'disconnected',
        timestamp: new Date().toISOString(),
      },
    };
    res.status(connected ? 200 : 503).json(body);
  }));

  app.post('/api/contact', contactLimiter, validate(contactSchema), asyncHandler(async (req, res) => {
    const inquiry = await Inquiry.create({
      name: req.body.name,
      email: req.body.email.toLowerCase(),
      company: req.body.company,
      message: req.body.message,
    });
    if (config.smtp.host && config.contactTo) {
      try {
        await sendMail({
          to: config.contactTo,
          subject: `Aurion contact from ${inquiry.name}`,
          text: `${inquiry.name} <${inquiry.email}>\n${inquiry.company}\n\n${inquiry.message}`,
        });
      } catch (err) {
        console.error(JSON.stringify({ level: 'error', msg: 'contact_email_failed', error: err.message }));
      }
    }
    res.status(201).json({ success: true, message: 'Thanks. We received your message.' });
  }));

  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api', catalogRoutes);
  app.use('/api', commerceRoutes);
  app.use('/api', partiesRoutes);
  app.use('/api', insightsRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

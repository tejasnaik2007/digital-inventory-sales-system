import nodemailer from 'nodemailer';
import { config } from './config.js';
import { ApiError } from './errors.js';

let customTransport = null;
let lastMail = null;

export function setMailTransport(transport) {
  customTransport = transport;
}

export function takeLastMail() {
  const value = lastMail;
  lastMail = null;
  return value;
}

export function mailConfigured() {
  return Boolean(customTransport || config.smtp.host || config.env === 'test');
}

export async function sendMail({ to, subject, text, html }) {
  const payload = { from: config.smtp.from, to, subject, text, html };
  if (customTransport) {
    const info = await customTransport.sendMail(payload);
    lastMail = info.message ? safeParse(info.message) : payload;
    return info;
  }
  if (!config.smtp.host) {
    if (config.env === 'test') {
      lastMail = payload;
      return { messageId: 'test', test: true };
    }
    throw new ApiError(503, 'Email delivery is not configured');
  }
  const transport = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  return transport.sendMail(payload);
}

function safeParse(message) {
  try {
    return JSON.parse(message);
  } catch {
    return { message };
  }
}

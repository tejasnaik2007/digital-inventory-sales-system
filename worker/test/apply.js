import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach } from 'vitest';

const tables = [
  'batch_guard',
  'sale_items',
  'sales',
  'purchase_items',
  'purchases',
  'inventory_transactions',
  'notifications',
  'audit_logs',
  'password_resets',
  'refresh_tokens',
  'products',
  'customers',
  'suppliers',
  'categories',
  'counters',
  'inquiries',
  'users',
];

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

beforeEach(async () => {
  for (const table of tables) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
});

import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: path.resolve(import.meta.dirname, '../wrangler.jsonc') },
      miniflare: {
        bindings: {
          JWT_ACCESS_SECRET: 'test-access-secret-32-characters-min',
          JWT_REFRESH_SECRET: 'test-refresh-secret-32-characters-min',
          SETUP_TOKEN: 'setup-test-token',
          BCRYPT_ROUNDS: '4',
          TEST_MIGRATIONS: await readD1Migrations(path.resolve(import.meta.dirname, '../migrations')),
        },
      },
    })),
  ],
  test: {
    setupFiles: ['./test/apply.js'],
  },
});

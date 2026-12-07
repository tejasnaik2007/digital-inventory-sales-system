import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: './tests/globalSetup.js',
    setupFiles: ['./tests/setup.js'],
    fileParallelism: false,
    hookTimeout: 180000,
    testTimeout: 30000,
    globalSetupTimeout: 300000,
    env: {
      NODE_ENV: 'test',
      JWT_ACCESS_SECRET: 'test-access-secret-32-characters-min',
      JWT_REFRESH_SECRET: 'test-refresh-secret-32-characters-min',
      CLIENT_URL: 'http://localhost:5173',
      COOKIE_SECURE: 'false',
      COOKIE_SAMESITE: 'lax',
    },
  },
});

import { defineConfig, devices } from '@playwright/test';

// Its own ports and database, so it can run beside "npm run dev" and "npm test".
const database = new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://school:school@localhost:5452/school_test');
database.pathname += '_browser';
const env = { NODE_ENV: 'development', DATABASE_URL: database.href, PORT: '4210', API_PORT: '4210', WEB_PORT: '5185', WEB_ORIGIN: 'http://localhost:5185', SMTP_USER: '', SMTP_PASSWORD: '', DARAJA_CONSUMER_KEY: '' };
process.env.E2E_DATABASE_URL = database.href;
const timeout = 120_000;

export default defineConfig({
  testDir: 'e2e',
  // The tests share one school.
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], baseURL: env.WEB_ORIGIN, actionTimeout: 10_000, trace: 'retain-on-failure' },
  projects: [
    { name: 'sign in', testMatch: 'sign-in.setup.ts' },
    { name: 'journeys', testMatch: '*.spec.ts', dependencies: ['sign in'] },
  ],
  webServer: [
    { command: 'node e2e/api.ts', url: 'http://localhost:4210/api/v1/health', timeout, env },
    // The built app, as people get it.
    { command: 'cd apps/web && npx vite build --outDir ../../var/browser-test --emptyOutDir && npx vite preview --outDir ../../var/browser-test', url: env.WEB_ORIGIN, timeout, env },
  ],
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: { WEB_ORIGIN: 'http://localhost:5175', NODE_ENV: 'test' },
    globalSetup: './test/global-setup.ts',
    setupFiles: './test/worker-setup.ts',
    // Each worker has its own database, so files can run at the same time.
    maxWorkers: 3,
    // Password hashing is slow by design, more so on a busy machine.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});

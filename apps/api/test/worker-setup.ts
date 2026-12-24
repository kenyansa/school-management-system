import { testUrl } from './databases.ts';

process.env.DATABASE_URL = testUrl(Number(process.env.VITEST_POOL_ID), true);

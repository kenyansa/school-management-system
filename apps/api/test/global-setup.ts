import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { testUrl, WORKERS } from './databases.ts';

/** Brings the test database up to date, then copies it once for each worker. */
export default async function setup() {
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: testUrl() }, stdio: ['ignore', 'ignore', 'inherit'] });
  const server = new URL(testUrl());
  const name = server.pathname.slice(1);
  server.pathname = '/postgres';
  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: server.href }) });
  for (let i = 1; i <= WORKERS; i++) {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}_${i}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}_${i}" TEMPLATE "${name}"`);
  }
  await admin.$disconnect();
}

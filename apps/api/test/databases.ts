export const WORKERS = 3;
const base = process.env.TEST_DATABASE_URL ?? 'postgresql://school:school@localhost:5452/school_test';
// Tests wipe their databases, so refuse to run against anything else.
if (!new URL(base).pathname.endsWith('_test')) throw new Error('Test database name must end in _test');

export function testUrl(worker?: number, fast = false) {
  const url = new URL(base);
  if (worker) url.pathname += `_${worker}`;
  // Don't wait for the disk on every write: test data needn't survive a crash.
  if (fast) url.search = '?options=-c%20synchronous_commit%3Doff';
  return url.href;
}

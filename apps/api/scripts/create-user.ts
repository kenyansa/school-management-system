// Usage: npm run user:create -- <role> <email> "<name>"
// The password is read from standard input, so it stays out of shell history.
import { createInterface } from 'node:readline';
import { roles } from '@school/shared';
import { z } from 'zod';
import { db } from '../src/lib/db.ts';
import { hashPassword } from '../src/lib/hash.ts';

const [role, email, name] = z.tuple([z.enum(roles), z.string().toLowerCase().pipe(z.email()), z.string().min(1)]).parse(process.argv.slice(2));
if (process.stdin.isTTY) process.stdout.write('Password (12 characters or more, shown as you type): ');
const lines = createInterface({ input: process.stdin });
const { value } = await lines[Symbol.asyncIterator]().next();
lines.close();
const password = z.string().min(12).max(200).parse(value);
await db.user.create({ data: { roles: [role], email, name, passwordHash: await hashPassword(password) } });
console.log(`Created ${role} ${email}`);
await db.$disconnect();

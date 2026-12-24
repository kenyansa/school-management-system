import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createTransport } from 'nodemailer';
import { config } from './config.ts';

const { SMTP_HOST: host, SMTP_PORT: port, SMTP_USER: user, SMTP_PASSWORD: pass } = config;
const outbox = resolve(import.meta.dirname, '../../../../var/mail');

/** False only in production without SMTP settings. Development saves its emails in var/mail. */
export const emailEnabled = Boolean(user) || config.NODE_ENV === 'development' || config.NODE_ENV === 'test';

const transport = user
  ? createTransport({ host, port, secure: port === 465, requireTLS: true, auth: { user, pass }, connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 30_000 })
  : null;

/** Emails "sent" by tests. */
export const testMail: { to: string; subject: string; body: string }[] = [];

export async function sendEmail(to: string, subject: string, body: string) {
  if (config.NODE_ENV === 'test') return void testMail.push({ to, subject, body });
  if (transport) return void (await transport.sendMail({ from: { name: 'School Management', address: user! }, to, subject, text: body }));
  await mkdir(outbox, { recursive: true });
  const file = join(outbox, `${Date.now()}.txt`);
  await writeFile(file, `To: ${to}\nSubject: ${subject}\n\n${body}\n`, { mode: 0o600 });
  console.log(`Email saved in ${file}`);
}

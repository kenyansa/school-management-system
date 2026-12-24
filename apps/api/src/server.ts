import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { createApp } from './app.ts';
import { config } from './lib/config.ts';
import { db } from './lib/db.ts';
import { checkDuePayments } from './modules/payments.ts';

// Node gives up on a connection after 250 ms by default, too short for slow links to Safaricom.
setDefaultAutoSelectFamilyAttemptTimeout(5000);

const server = createApp().listen(config.PORT, () => {
  console.log(`API listening on http://localhost:${config.PORT}`);
});

let checking = false;
/** Settles payments by asking M-Pesa. Safe with several servers: a payment settles once. */
const job = setInterval(() => {
  if (checking) return;
  checking = true;
  void checkDuePayments().catch(console.error).finally(() => (checking = false));
}, 3000);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(job);
    server.close(() => void db.$disconnect().then(() => process.exit(0)));
  });
}

import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { createApp } from './app.ts';
import { config } from './lib/config.ts';
import { db } from './lib/db.ts';

// Node gives up on a connection after 250 ms by default, too short for slow links to Safaricom.
setDefaultAutoSelectFamilyAttemptTimeout(5000);

const server = createApp().listen(config.PORT, () => {
  console.log(`API listening on http://localhost:${config.PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => void db.$disconnect().then(() => process.exit(0)));
  });
}

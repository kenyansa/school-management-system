# School Management

For a Kenyan secondary school: student records, library and textbooks, marks and report cards, M-Pesa payments for lost items, and clearance.

## Run it

Needs Node.js 24 and PostgreSQL 16 or later installed (it doesn't need to be running).

```sh
npm install
cp .env.example .env
npm run db:up        # a private PostgreSQL in var/pg, on port 5452
npm run db:migrate
npm run user:create -- admin you@example.com "Your Name"
npm run dev          # http://localhost:5175
```

To look around first, use an invented school instead of `user:create`. It needs an empty database:

```sh
npm run db:sample
```

It prints who can sign in. The administrator, principal, finance and clearance accounts ask for an authenticator app on first sign-in; teachers and the librarian don't.

Without SMTP settings, emails such as invitations are saved in `var/mail`.

`npm run typecheck` and `npm test` check everything. Tests use their own databases, whose names start with `school_test`.

`npm run test:browser` goes through the main journeys in a real browser: sign-in, publishing, textbooks, payments, clearance and certificates. Run `npx playwright install chromium` once first.

## M-Pesa

Put the school's own Daraja keys in `.env` (`DARAJA_CONSUMER_KEY`, `DARAJA_CONSUMER_SECRET`, `DARAJA_SHORTCODE`, `DARAJA_PASSKEY`) and restart. Never commit them. Without keys, prompts are off and finance records payments by hand.

A payment counts only when M-Pesa confirms it in a status check, so the sandbox works without a public address. Live payments also need `PUBLIC_API_URL`.

## Backups

Make a key with `openssl rand -base64 32`, put it in `.env` as `BACKUP_KEY`, and **keep a copy somewhere else**. Without the key, no backup can be opened. Set `BACKUP_DIR` to another disk or a synced folder, because a backup on the same disk is lost with it.

| Command | What it does |
|---|---|
| `npm run backup` | Saves one encrypted copy of the database and removes copies older than 30 days |
| `npm run backup:check` | Restores the newest copy into a temporary database and counts what is in it. Fails if the copy is more than a day old |
| `npm run restore -- <file>` | Restores into the database in `DATABASE_URL`, which must be empty |

To run it every night at 01:00, add this with `crontab -e`:

```
0 1 * * * cd /path/to/school-management && npm run backup && npm run backup:check
```

Backups need PostgreSQL programs of the same version as the database server, such as `postgresql-client-16` for version 16.

To recover: create an empty database, point `DATABASE_URL` at it, restore, then run `npm run db:migrate`.

## Rules worth knowing

- **Certificates are never held back.** Kenyan law forbids it, so there is no setting for it and a test guards it. Money owed stays on record, with what the family agreed, under Money owed.
- **An empty mark is never zero.** It blocks publishing until someone enters a mark or a reason.
- **Published results don't change.** Corrections make a new version, and new grading rules apply only to unpublished exams.
- **Nobody approves their own work**: marks, waivers and payments typed in by hand need a second person.

## Layout

| Folder | Contents |
|---|---|
| `packages/shared` | Permissions, input rules and grading, used by both sides |
| `apps/api` | Express, Prisma and PostgreSQL. Every route is declared with `route()`, which enforces its permission |
| `apps/web` | React and Tailwind CSS |

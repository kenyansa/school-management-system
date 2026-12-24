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

Without SMTP settings, emails such as invitations are saved in `var/mail`.

`npm run typecheck` and `npm test` check everything. Tests use their own databases, whose names start with `school_test`.

## Layout

| Folder | Contents |
|---|---|
| `packages/shared` | Permissions, input rules and grading, used by both sides |
| `apps/api` | Express, Prisma and PostgreSQL. Every route is declared with `route()`, which enforces its permission |
| `apps/web` | React and Tailwind CSS |

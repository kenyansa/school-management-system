# School Management

For a Kenyan secondary school: student records, library and textbooks, marks and report cards, M-Pesa payments for lost items, and clearance.

**[Watch the 4-minute demo](https://kenyansa.github.io/school-management-system/#demo)** · **[Project page](https://kenyansa.github.io/school-management-system/)**

[![A student's page, with a graph of their results since admission.](site/images/student.webp)](https://kenyansa.github.io/school-management-system/#demo)

[Run it](#run-it) · [How the app works](#how-the-app-works) · [M-Pesa](#m-pesa) · [Backups](#backups) · [Rules worth knowing](#rules-worth-knowing)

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

## How the app works

Each person signs in and sees only the menus their work needs. The usual order is:

1. An administrator sets up the school year, subjects, classes, staff and students.
2. Departments and the library register their books and **give each title a price**.
3. Teachers give out books, enter marks and write comments.
4. A lost or damaged book becomes a charge in shillings, which is paid, replaced or waived.
5. When students leave, clearance shows what each one still has to return or pay.

The school and people in the pictures are made up.

### Who does what

An administrator gives out the first five roles under **Staff**. The other three come by themselves from **School setup**: assign someone a group, a class or a department and they get the menus for it.

| Who | What they do |
|---|---|
| Administrator | Students, school setup, staff, settings, grading, creating exams, audit log |
| Principal | Approves marks and waivers, comments on and publishes results, reviews payments |
| Librarian | Library titles, lending, returns and M-Pesa payments for library books |
| Finance | Takes payments, records refunds, follows up money owed |
| Clearance office | Clears leavers, takes M-Pesa payments, hands over certificates |
| Teacher | Gives out textbooks and enters marks, for their own groups |
| Class teacher | Comments, activities and report cards, for their own class |
| Head of department | The department's titles, copies and prices; approves its teachers' marks |

If a class teacher is away, the principal or an administrator names someone under **Stand-ins**, with a first and last day. On those days the stand-in can do everything the class teacher can for that class. It ends by itself, or sooner with **End now**. Report cards still show the class teacher's name, so a stand-in signs on their behalf.

Administrators, the principal, finance and the clearance office also need a code from an authenticator app to sign in.

| | |
|---|---|
| ![The principal's home page.](site/images/home.webp)<br>**What the principal sees** | ![Staff, with their roles.](site/images/staff.webp)<br>**Staff and their roles** |

### Set up the school

Under **School setup**, in this order: the year and its three terms, departments and their heads, subjects, streams, classes, then teaching groups.

- A **stream** is the whole year group, such as Grade 10. A **class** is part of it, such as Grade 10 East.
- A **teaching group** joins a subject, a teacher and students. It is either a whole class, or chosen students for an elective. Books and marks both work through these groups.

Only an administrator can register students. Under **Students**, add them one at a time, or import them from a spreadsheet saved as CSV. The columns are `admission_no`, `name`, `sex`, `class`, `admitted_on`, `born_on`, `pathway`, `guardian_name`, `guardian_phone` and `relationship`. Every problem is listed first, and nothing is saved until the whole file is right.

At the end of the year, **Start** the next one from School setup. Every exam must be published first. Students move up with their class, groups and teachers, except those you list as repeating. The final year is marked as finished. This can't be undone, so make a backup first.

| | |
|---|---|
| ![The classes and subject groups of Grade 10.](site/images/setup.webp)<br>**Classes, groups and teachers** | ![The list of students, with search and filters.](site/images/students.webp)<br>**Students** |

### Register books and set their price

This is where a book gets its **value in shillings**.

1. Open **Books and items**. Heads of department add textbooks for their own subjects; the librarian adds library books. Dictionaries, calculators and other lent items go here too.
2. Fill in the title, subject and **Replacement price, KES**.
3. Under **Change**, add the number of copies. Each gets its own number, such as `ENG-0012` for English or `LIB-0012` for the library.
4. Print barcode labels, or write each number inside its copy.

To change a price later, use **Change**, then **Save price**. The new price applies only to books lost or damaged from then on. A title without a price can be lent, but it can't be marked as lost until someone sets one.

![Titles with their prices, and how many copies are available, on loan and lost.](site/images/titles.webp)

### Assign textbooks to students

The teacher does this for a whole group at once:

1. Open **Textbooks** and choose the group, such as Grade 11 East English.
2. Choose the title. The page lists every student and the copies they already have.
3. Type or scan the copy number next to each student, or press **Fill in the next available numbers**.
4. Press **Give out**. If any number is wrong or already with someone else, nothing is saved and the problem shows beside that student.
5. **Print list to sign** gives a page with every student, their copy number and space for a signature.

Textbooks are due back at the end of term 3. A student can hold one copy of each title.

| | |
|---|---|
| ![Each student in a group, with the number of their copy.](site/images/textbooks.webp)<br>**Who has which copy** | ![A printed list with a space for each signature.](site/images/book-list.webp)<br>**The list to sign** |

### Lend library books

At the **Library desk**, find the student by admission number and type or scan the copy number. The normal limits are 3 books for 14 days, renewed at most twice. The librarian can lend past the limit, or to someone with an overdue book, by giving a reason.

![The library desk, with a student's loans.](site/images/library.webp)

### Take books back

Type or scan the copy number under **Take something back** and choose its condition. The copy number decides whose loan is closed, so it is right even if a friend brings the book.

**On loan** lists everything out, overdue or lost. It is linked from the Textbooks page, and from the Library desk as Overdue books.

### When a book becomes a charge

| What happens | What the student owes |
|---|---|
| **Lost** | The title's full replacement price on that day |
| **Damaged**, with "Charge for damage" ticked | Half the price. The share is in Settings |
| **Late**, library only | Nothing, unless Settings has a late fee per school day. Never more than the price |
| Lost, then **Found** | The unpaid charge is cancelled. If it was already paid, finance decides on a refund |
| Lost, then **Replaced** with the same title | The unpaid charge is cancelled and the new book gets its own number |

Example: a book priced at KES 900 costs KES 900 if lost and KES 450 if damaged.

### Pay a charge

Tick what is being paid under **Charges**, for one student at a time. Then either:

- **Send M-Pesa prompt.** Type the phone that will pay, which can be a parent's. They enter their PIN, and the charge is settled when M-Pesa confirms it.
- **Record by hand.** Finance types the M-Pesa code of a payment already made. It counts only after a second person checks it against the statement and confirms it.

A paid charge has a printable receipt. **Payments** lists every payment, and anything finance has to look into, such as a different amount arriving. A refund is sent outside the app, then recorded there.

If a family can't pay, a teacher, the librarian or the clearance office asks for a **waiver** of all or part of the charge, and the principal decides. **Money owed** lists every debt with the family's phone number, what was agreed and the date they promised.

| | |
|---|---|
| ![Charges, with one chosen to be paid.](site/images/charges.webp)<br>**Taking a payment** | ![A payment that was confirmed, with its receipt.](site/images/payments.webp)<br>**Payments** |
| ![A waiver the principal approved.](site/images/waivers.webp)<br>**Waivers** | ![Each debt, with the family and what was agreed.](site/images/debts.webp)<br>**Money owed** |

### Exams and report cards

1. **Grading** (administrator or principal): start from CBC levels (EE, ME, AE, BE), letters (A to E) or the 8-4-4 grades, and change any name, range or points.
2. **Create the exam** for a stream and term. Its parts, such as a mid-term test at 30% and an end of term exam at 70%, must add up to 100%.
3. **Teachers enter marks.** Each row saves when you leave it. Type `A` for absent, which counts as zero, `E` for excused, which is left out of the result, or `N` for a subject not taken. Or choose **Paste marks from a spreadsheet**: copy the admission numbers and marks from Excel, check what was read, then save. Rows are matched by admission number, and nothing is saved while any row has a problem.
4. **Marks are submitted**, then approved or returned by the head of department or the principal.
5. **Class teachers write comments** and mark each one ready. They can start from a saved comment and edit it. The principal manages the ones the whole school shares, under **Saved comments**; those a teacher saves are private to that teacher. `{name}` in a saved comment becomes the student's first name. The principal can add a comment or return one.
6. **The principal publishes.** If a mark, an approval or a comment is missing, the page says which.
7. **Print report cards** for a class or one student: one A4 page with grades, remarks, activities, comments, progress since admission, and space for the class teacher, principal and parent to sign. Until results are published, each page says DRAFT.

A student's page shows their results as a graph since admission, with their activities, books and charges.

If a student transferred in, the class teacher or the principal can type in **Results from a previous school** on the same page, naming the document they were copied from. These are notes: they never change the graph, the averages or the report card.

| | |
|---|---|
| ![The mark sheets of one exam, and the state of each.](site/images/exam.webp)<br>**Which marks are in** | ![One group's marks, approved.](site/images/marks.webp)<br>**One group's marks** |
| ![Writing report comments, with averages and activities.](site/images/comments.webp)<br>**Report comments** | ![Averages and grades for each subject.](site/images/results.webp)<br>**Results** |
| ![A printed report card.](site/images/report-card.webp)<br>**Report card** | ![A grading scheme, with names, ranges and points.](site/images/grading.webp)<br>**Grading** |

### Clearance and certificates

The clearance office opens clearance for a whole stream, or for one student who leaves early. Each student then has a checklist that is worked out from the records:

- **Subjects and library** become clear by themselves when books are back and charges are paid, replaced or waived. If no book was ever recorded for a subject, the teacher has to confirm that nothing is owed.
- **Office items**, such as school fees and boarding, are ticked by the clearance office. The list is in Settings.

When every line is clear, the office clears the student and prints the letter. A student who leaves with something unpaid is closed with a recorded agreement instead, and gets a statement of what is owed.

Under **Certificates**, the office records each certificate that arrives and who collected it. Money owed is shown but never stops collection.

| | |
|---|---|
| ![One student's checklist.](site/images/clearance.webp)<br>**A checklist** | ![A printed clearance letter.](site/images/clearance-letter.webp)<br>**The letter** |
| ![Everyone who still has something to sort out.](site/images/clearances.webp)<br>**Clearance** | ![Certificates received and collected.](site/images/certificates.webp)<br>**Certificates** |

### Lists, downloads and history

Results, items on loan and money owed can each be downloaded for Excel. The **Audit log** shows who changed or downloaded what, and nobody can edit it.

![The audit log.](site/images/audit-log.webp)

### On a phone

The app also works on a phone. Wide tables scroll sideways.

| | | |
|---|---|---|
| ![A teacher's home page on a phone.](site/images/phone-home.webp)<br>**A teacher's menus** | ![Giving out textbooks on a phone.](site/images/phone-textbooks.webp)<br>**Textbooks** | ![A student's results on a phone.](site/images/phone-student.webp)<br>**A student's progress** |

### Not built yet

Timetables, student and parent logins, a school fees account (fees are only a tick at clearance), and hosting.

## M-Pesa

Put the school's own Daraja keys in `.env` (`DARAJA_CONSUMER_KEY`, `DARAJA_CONSUMER_SECRET`, `DARAJA_SHORTCODE`, `DARAJA_PASSKEY`) and restart. Never commit them. Without keys, prompts are off and finance records payments by hand.

A payment counts only when M-Pesa confirms it in a status check, so the sandbox works without a public address. Live payments also need `PUBLIC_API_URL`, and only with it does the receipt show the M-Pesa code.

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

## Who can see and do what

| File | What it decides |
|---|---|
| `packages/shared/src/permissions.ts` | **The rules.** Each permission, the roles that have it, and how far it reaches. Change access here |
| `apps/web/src/App.tsx` | Which permission each menu tab needs (`links`). This only hides tabs |
| `apps/api/src/lib/route.ts` | Refuses any request without the permission, whatever the screen shows |
| `apps/api/src/lib/scope.ts` | Which records someone sees, such as a teacher's own groups |

## Layout

| Folder | Contents |
|---|---|
| `packages/shared` | Permissions, input rules and grading, used by both sides |
| `apps/api` | Express, Prisma and PostgreSQL. Every route is declared with `route()`, which enforces its permission |
| `apps/web` | React and Tailwind CSS |
| `site` | The project page, its pictures and the demo video. GitHub Pages publishes it |

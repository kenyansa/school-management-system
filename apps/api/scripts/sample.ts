// Fills an empty database with an invented school: npm run db:sample
// Everyone's password is "sample school password". Never run this on real data.
import { presets, dueDate } from '@school/shared';
import type { Prisma } from '../src/generated/prisma/client.ts';
import { isProduction } from '../src/lib/config.ts';
import { db, toDate, today } from '../src/lib/db.ts';
import { hashPassword } from '../src/lib/hash.ts';
import { compute, loadExam } from '../src/modules/results.ts';
import { createYear, promote, syncClassGroups } from '../src/modules/school.ts';

const CLASSES = ['East', 'West'];
const PER_CLASS = Number(process.argv[2] ?? 20);
if (isProduction || (await db.user.count()) || (await db.student.count())) {
  console.error('The sample school needs an empty development database.');
  process.exit(1);
}

// The same "random" numbers every time, so everyone sees the same school.
let seed = 7;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)]!;
const terms = (y: number) => [[`${y}-01-05`, `${y}-04-03`], [`${y}-04-27`, `${y}-07-31`], [`${y}-08-24`, `${y}-12-31`]].map(([startsOn, endsOn]) => ({ startsOn: startsOn!, endsOn: endsOn! }));

const passwordHash = await hashPassword('sample school password');
const person = (name: string, roles: Prisma.UserCreateInput['roles'] = []) => db.user.create({ data: { name, roles, passwordHash, email: `${name.split(' ').at(-1)!.toLowerCase()}@school.example` } });
await person('Alice Admin', ['admin']);
await person('Paul Principal', ['principal']);
await person('Fatuma Finance', ['finance']);
await person('Leo Librarian', ['librarian']);
await person('Clara Clearance', ['clearance']);
const teachers = [];
for (const name of ['Grace Achieng', 'Peter Otieno', 'Mary Wanjiru', 'John Kiprop', 'Halima Yusuf', 'Daniel Mutua', 'Esther Nafula', 'Samuel Maina']) teachers.push(await person(name));

await db.settings.update({ where: { id: 1 }, data: { schoolName: 'Lakeview Senior School', motto: 'Learn, serve, lead', address: 'P.O. Box 100, Kisumu', phone: '0700 000 000', email: 'office@school.example' } });
const schemes: { id: string }[] = [];
for (const p of presets) schemes.push(await db.gradingScheme.create({ data: p }));

const departments: [string, [string, string, 'mathematics' | 'language' | 'other', number][]][] = [
  ['Languages', [['ENG', 'English', 'language', 0], ['KIS', 'Kiswahili', 'language', 1]]],
  ['Mathematics', [['MAT', 'Mathematics', 'mathematics', 2]]],
  ['Sciences', [['BIO', 'Biology', 'other', 3], ['CHE', 'Chemistry', 'other', 4], ['PHY', 'Physics', 'other', 5]]],
  ['Humanities', [['HIS', 'History', 'other', 6], ['BST', 'Business Studies', 'other', 7]]],
];
const subjects: { id: string; name: string; code: string; teacherId: string; titleId: string }[] = [];
for (const [name, list] of departments) {
  const department = await db.department.create({ data: { name, headId: teachers[list[0]![3]]!.id } });
  for (const [code, subject, kind, t] of list) {
    const row = await db.subject.create({ data: { code, name: subject, kind, departmentId: department.id } });
    const copies = Array.from({ length: PER_CLASS * 6 + 10 }, (_, i) => ({ number: `${code}-${String(i + 1).padStart(4, '0')}`, condition: 'good' as const }));
    const title = await db.title.create({ data: { kind: 'textbook', name: `${subject} Learner's Book`, subjectId: row.id, price: 600 + Math.floor(random() * 8) * 50, copies: { create: copies } } });
    subjects.push({ id: row.id, name: subject, code, teacherId: teachers[t]!.id, titleId: title.id });
  }
}
for (const [name, author, price] of [['The River and the Source', 'Margaret Ogola', 650], ['Weep Not, Child', "Ngugi wa Thiong'o", 550], ['Oxford English Dictionary', null, 1200]] as const) {
  await db.title.create({ data: { kind: 'library', name, author, price, copies: { create: Array.from({ length: 6 }, (_, i) => ({ number: `LIB-${String(['The', 'Wee', 'Oxf'].indexOf(name.slice(0, 3)) * 6 + i + 1).padStart(4, '0')}` })) } } });
}

const first = ['Amina', 'Brian', 'Chebet', 'Dennis', 'Emily', 'Farah', 'Gloria', 'Hassan', 'Irene', 'James', 'Khadija', 'Lucy', 'Moses', 'Naomi', 'Oscar', 'Purity', 'Ruth', 'Steve', 'Tabitha', 'Victor'];
const family = ['Odhiambo', 'Kamau', 'Mwangi', 'Koech', 'Barasa', 'Hussein', 'Muthoni', 'Njoroge', 'Wekesa', 'Akinyi', 'Kilonzo', 'Rotich'];
let admission = 1000;
async function admit(classId: string, on: string, bornIn: number) {
  for (let i = 0; i < PER_CLASS; i++) {
    const surname = pick(family);
    await db.student.create({
      data: {
        admissionNo: String(++admission), name: `${pick(first)} ${surname}`, sex: random() < 0.5 ? 'female' : 'male', bornOn: toDate(`${bornIn}-0${1 + Math.floor(random() * 9)}-15`), pathway: pick(['STEM', 'Social Sciences']), admittedOn: toDate(on),
        guardians: { create: { name: `${pick(['Mary', 'Joseph', 'Agnes', 'Peter'])} ${surname}`, phone: `2547000${String(10000 + admission).slice(0, 5)}`, relationship: pick(['Mother', 'Father']) } },
        consents: { create: { purpose: 'Keeping school records', givenBy: `Parent ${surname}`, givenOn: toDate(on), proof: 'Admission form' } },
        classes: { create: { classId, from: toDate(on) } },
      },
    });
  }
  await syncClassGroups(db, classId);
}

const lastYear = Number(today().slice(0, 4)) - 1;
await createYear(db, { year: lastYear, terms: terms(lastYear) });
const year = await db.academicYear.findFirstOrThrow();
for (const level of [10, 11, 12]) {
  const stream = await db.stream.create({ data: { yearId: year.id, name: `Grade ${level}`, level, final: level === 12 } });
  for (const [i, name] of CLASSES.entries()) {
    const klass = await db.schoolClass.create({ data: { streamId: stream.id, name, classTeacherId: teachers[(level - 10) * 2 + i]!.id } });
    await db.teachingGroup.createMany({ data: subjects.map((s) => ({ streamId: stream.id, classId: klass.id, subjectId: s.id, teacherId: s.teacherId, name: `Grade ${level} ${name} ${s.name}` })) });
    await admit(klass.id, `${lastYear - (level - 10)}-01-05`, lastYear - level - 5);
  }
}

const ability = new Map<string, number>();
const comments = ['A steady term. Keep asking questions in class.', 'Good progress, especially in practical work. Aim for more reading at home.', 'Shows real promise. More care with revision will lift these results.', 'Polite and hard-working. Practise past questions each week.'];
async function exam(term: Prisma.TermGetPayload<object>, streamId: string, state: 'published' | 'entering' | 'comments') {
  const { id } = await db.exam.create({ data: { termId: term.id, streamId, schemeId: schemes[0]!.id, parts: { create: [{ position: 0, name: 'Mid-term test', weight: 30, maxMark: 40 }, { position: 1, name: 'End of term exam', weight: 70, maxMark: 100 }] } } });
  const full = await loadExam(db, id);
  const groups = await db.teachingGroup.findMany({ where: { streamId }, include: { members: true } });
  const marks: Prisma.MarkCreateManyInput[] = [];
  for (const [i, g] of groups.entries()) {
    if (state === 'entering' && i % 3 === 0) continue;
    for (const { studentId } of g.members) {
      const base = ability.get(studentId) ?? 38 + random() * 45;
      ability.set(studentId, Math.min(92, base + (random() - 0.4) * 1.2));
      for (const p of full.parts) marks.push({ partId: p.id, studentId, subjectId: g.subjectId, score: Math.round((Math.max(4, Math.min(98, base + (random() - 0.5) * 26)) * p.maxMark) / 100) });
    }
    await db.markSheet.create({ data: { examId: id, groupId: g.id, enteredBy: g.teacherId ? [g.teacherId] : [], state: state === 'entering' ? 'open' : 'approved' } });
  }
  await db.mark.createMany({ data: marks });
  if (state !== 'published') return;
  const students = new Set(groups.flatMap((g) => g.members.map((m) => m.studentId)));
  await db.reportComment.createMany({ data: [...students].map((studentId) => ({ examId: id, studentId, classText: pick(comments), ready: true, principal: 'Well done. Aim higher next term.' })) });
  const reports = await compute(db, full);
  await db.reportVersion.createMany({ data: reports.map((r) => ({ examId: id, studentId: r.studentId, version: 1, data: r as unknown as Prisma.InputJsonValue })) });
  await db.exam.update({ where: { id }, data: { state: 'published', publishedAt: term.endsOn } });
}

const clubs = [['Drama club', 'Stage manager', 'County finals'], ['Football', 'Midfielder', ''], ['Debate club', 'Member', ''], ['Choir', 'Soprano', 'Regional festival'], ['Scouts', 'Patrol leader', '']] as const;
async function examsOf(yearId: string, current: boolean) {
  const streams = await db.stream.findMany({ where: { yearId }, include: { classes: { include: { members: true } } } });
  for (const term of await db.term.findMany({ where: { yearId }, orderBy: { number: 'asc' } })) {
    for (const s of streams.filter((x) => x.classes.some((c) => c.members.length))) {
      await exam(term, s.id, !current || term.number < 3 ? 'published' : s.level === 11 ? 'comments' : 'entering');
      const members = s.classes.flatMap((c) => c.members).filter(() => random() < 0.4);
      await db.studentActivity.createMany({ data: members.map((m) => { const [name, role, achievement] = pick(clubs); return { studentId: m.studentId, termId: term.id, name, role, achievement }; }) });
    }
  }
}
await examsOf(year.id, false);
await db.$transaction((tx) => promote(tx, { year: lastYear + 1, terms: terms(lastYear + 1), repeat: [] }), { timeout: 60_000 });
const now = await db.academicYear.findFirstOrThrow({ where: { current: true } });
for (const c of await db.schoolClass.findMany({ where: { stream: { yearId: now.id, level: 10 } } })) {
  await admit(c.id, `${lastYear + 1}-01-05`, lastYear - 14);
}
// The new lowest stream has classes but no groups yet.
const grade10 = await db.stream.findFirstOrThrow({ where: { yearId: now.id, level: 10 }, include: { classes: true } });
for (const [i, c] of grade10.classes.entries()) {
  await db.schoolClass.update({ where: { id: c.id }, data: { classTeacherId: teachers[6 + i]!.id } });
  await db.teachingGroup.createMany({ data: subjects.map((s) => ({ streamId: grade10.id, classId: c.id, subjectId: s.id, teacherId: s.teacherId, name: `Grade 10 ${c.name} ${s.name}` })) });
  await syncClassGroups(db, c.id);
}
await examsOf(now.id, true);

// Textbooks for this year. Final-year students have returned most of theirs.
for (const s of subjects) {
  const copies = await db.copy.findMany({ where: { titleId: s.titleId }, orderBy: { number: 'asc' } });
  const members = await db.groupMember.findMany({ where: { group: { subjectId: s.id, stream: { yearId: now.id } } }, include: { group: { include: { stream: true } } }, orderBy: { studentId: 'asc' } });
  for (const [i, m] of members.entries()) {
    const leaver = m.group.stream.level === 12;
    const lost = leaver && random() < 0.05;
    // One teacher forgot to record these, which clearance must notice.
    if (leaver && s.code === 'HIS') continue;
    const returned = leaver && !lost && random() < 0.93;
    const closed = returned || lost;
    const loan = await db.loan.create({ data: { kind: 'textbook', copyId: copies[i]!.id, studentId: m.studentId, subjectId: s.id, issuedBy: 'Sample', issuedOn: toDate(`${now.year}-01-12`), dueOn: toDate(`${now.year}-12-31`), conditionOut: 'good', ...(closed && { closedOn: toDate(today()), outcome: lost ? 'lost' as const : 'returned' as const }) } });
    await db.copy.update({ where: { id: copies[i]!.id }, data: { state: lost ? 'lost' : returned ? 'available' : 'on_loan' } });
    if (lost) {
      const title = await db.title.findUniqueOrThrow({ where: { id: s.titleId } });
      await db.charge.create({ data: { studentId: m.studentId, loanId: loan.id, kind: 'textbook', subjectId: s.id, description: `Lost: ${title.name} (${copies[i]!.number})`, amount: title.price! } });
    }
  }
}
const readers = await db.student.findMany({ where: { status: 'active' }, take: 8, orderBy: { admissionNo: 'desc' } });
const shelf = await db.copy.findMany({ where: { title: { kind: 'library' } }, orderBy: { number: 'asc' }, take: 8 });
for (const [i, s] of readers.entries()) {
  await db.loan.create({ data: { kind: 'library', copyId: shelf[i]!.id, studentId: s.id, issuedBy: 'Leo Librarian', issuedOn: toDate(today()), dueOn: toDate(i < 2 ? `${now.year}-11-02` : dueDate(today(), 14)), conditionOut: 'good' } });
  await db.copy.update({ where: { id: shelf[i]!.id }, data: { state: 'on_loan' } });
}
const { officeItems } = await db.settings.findUniqueOrThrow({ where: { id: 1 } });
const leavers = await db.student.findMany({ where: { classes: { some: { to: null, class: { stream: { yearId: now.id, level: 12 } } } } } });
await db.clearance.createMany({ data: leavers.map((s) => ({ studentId: s.id, officeItems })) });

console.log(`Lakeview Senior School is ready: ${await db.student.count()} students.\nSign in as admin@school.example, principal@…, finance@…, librarian@…, clearance@… or a teacher such as achieng@school.example.\nPassword: sample school password`);
await db.$disconnect();

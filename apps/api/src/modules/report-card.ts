import type { Response } from 'express';
import { oneDecimal } from '@school/shared';
import { db, toDay } from '../lib/db.ts';
import { sendPdf } from '../lib/pdf.ts';
import type { FullExam, Published, Report } from './results.ts';
import { getSettings } from './school.ts';

const LEFT = 42;
const RIGHT = 553;
const WIDTH = RIGHT - LEFT;
const INK = '#0f172a';
const SOFT = '#475569';
const LINE = '#cbd5e1';
const BRAND = '#14532d';

const longDate = (day: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
const percent = (value: number | null) => (value === null ? '–' : String(oneDecimal(value)));

type School = Awaited<ReturnType<typeof getSettings>>;
interface Page { school: School; exam: FullExam; card: Published; past: Report[]; opens: string | null; printed: string }

/** Shortens text that would not fit, so one long comment can't push the signatures off the page. */
function fit(doc: PDFKit.PDFDocument, text: string, width: number, height: number) {
  let out = text;
  while (out && doc.heightOfString(out, { width }) > height) out = out.slice(0, Math.max(0, out.length - 12)).trimEnd() + '…';
  return out;
}

function draw(doc: PDFKit.PDFDocument, { school, exam, card: { report: r, version }, past, opens, printed }: Page) {
  const text = (value: string, x: number, y: number, options: PDFKit.Mixins.TextOptions = {}) => doc.text(value, x, y, { lineBreak: false, ...options });
  const rule = (y: number, from = LEFT, to = RIGHT) => doc.moveTo(from, y).lineTo(to, y).lineWidth(0.6).stroke(LINE);
  const heading = (value: string, y: number) => {
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(BRAND);
    text(value, LEFT, y);
    doc.fillColor(INK);
  };

  // School
  doc.font('Helvetica-Bold').fontSize(17).fillColor(BRAND).text(school.schoolName, LEFT, 36, { width: WIDTH, align: 'center', height: 20, ellipsis: true });
  doc.font('Helvetica').fontSize(8.5).fillColor(SOFT);
  doc.text([school.address, school.phone, school.email].filter(Boolean).join('  ·  '), LEFT, 57, { width: WIDTH, align: 'center', height: 11, ellipsis: true });
  if (school.motto) doc.font('Helvetica-Oblique').text(school.motto, LEFT, 69, { width: WIDTH, align: 'center', height: 11, ellipsis: true });
  doc.rect(LEFT, 84, WIDTH, 21).fill(BRAND);
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#ffffff').text(`REPORT CARD  ·  TERM ${r.term}, ${r.year}`, LEFT, 90, { width: WIDTH, align: 'center', lineBreak: false });

  // Student
  const details: [string, string][] = [
    ['Name', r.name], ['Admission no.', r.admissionNo], ['Class', r.className ?? '–'],
    ['Class teacher', r.classTeacher ?? '–'], ['Subjects', String(r.subjects.length)], ['Grading', r.scheme.name],
  ];
  details.forEach(([label, value], i) => {
    const x = LEFT + (i % 3) * (WIDTH / 3);
    const y = 114 + Math.floor(i / 3) * 25;
    doc.font('Helvetica').fontSize(7.5).fillColor(SOFT);
    text(label, x, y);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(value, x, y + 9, { width: WIDTH / 3 - 10, height: 12, ellipsis: true });
  });

  // Marks. Rows shrink a little for a student with many subjects.
  const columns = [LEFT, 200, 246, 290, 332, 455];
  const top = 170;
  const row = Math.min(17, 238 / Math.max(r.subjects.length, 1));
  doc.rect(LEFT, top, WIDTH, 17).fill('#e8f0ea');
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(INK);
  ['Subject', 'Mark %', 'Grade', 'Points', 'Remark', 'Teacher'].forEach((h, i) => text(h, columns[i]! + 4, top + 5));
  let y = top + 17;
  for (const s of r.subjects) {
    const line = y + (row - 8) / 2;
    doc.font('Helvetica').fontSize(8.5);
    const cells = [s.subject, s.state === 'ok' ? percent(s.percent) : s.state === 'excused' ? 'Excused' : 'Missing', s.grade ?? '–', s.points === null ? '–' : String(s.points), s.remark, s.teacher ?? '–'];
    cells.forEach((c, i) => {
      doc.font(i === 2 ? 'Helvetica-Bold' : 'Helvetica').text(c, columns[i]! + 4, line, { width: (columns[i + 1] ?? RIGHT) - columns[i]! - 8, height: 9, ellipsis: true });
    });
    y += row;
    rule(y);
  }
  doc.font('Helvetica-Bold').fontSize(9.5);
  y += 6;
  text(`Average: ${percent(r.mean)}%${r.meanGrade ? ` (${r.meanGrade})` : ''}`, LEFT + 4, y);
  if (r.overall && 'label' in r.overall && exam.scheme.overall === 'best_seven') text(`Overall grade: ${r.overall.label} (${r.overall.points} points)`, 246, y);
  if (r.overall && 'reason' in r.overall) text(`No overall grade: ${r.overall.reason.toLowerCase()}`, 246, y);
  y += 15;
  doc.font('Helvetica').fontSize(7).fillColor(SOFT).text(`Key: ${r.scheme.bands.map((b) => `${b.label} ${b.min}–${b.max}`).join('   ')}`, LEFT + 4, y, { width: WIDTH - 8, height: 17, ellipsis: true });

  // Progress on the left, activities on the right
  y += 24;
  const middle = LEFT + WIDTH / 2;
  heading('Progress since admission (average %)', y);
  heading2(doc, 'Co-curricular activities', middle + 10, y);
  graph(doc, timeline([...past, r]), LEFT, y + 14, WIDTH / 2 - 14, 84);
  doc.font('Helvetica').fontSize(8.5).fillColor(INK);
  const activities = r.activities.length ? r.activities.map((a) => [a.name, a.role, a.achievement].filter(Boolean).join(', ')).join('\n') : 'None recorded this term';
  doc.text(fit(doc, activities, WIDTH / 2 - 10, 80), middle + 10, y + 14, { width: WIDTH / 2 - 10 });

  // Comments
  y += 108;
  const comment = (title: string, value: string, height: number) => {
    heading(title, y);
    doc.font('Helvetica').fontSize(9).fillColor(INK);
    doc.text(fit(doc, value || ' ', WIDTH, height), LEFT, y + 13, { width: WIDTH });
    y += height + 18;
  };
  comment("Class teacher's comment", r.classComment, 54);
  comment("Principal's comment", r.principalComment, 32);

  // Signatures are left empty: these are signed by hand after printing.
  const sign = 722;
  const third = WIDTH / 3;
  [['Class teacher', r.classTeacher ?? ''], ['Principal', ''], ['Parent or guardian', '']].forEach(([who, name], i) => {
    const x = LEFT + i * third;
    doc.moveTo(x, sign).lineTo(x + third - 16, sign).lineWidth(0.8).stroke(INK);
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(INK);
    text(`${who}'s signature`, x, sign + 4);
    doc.font('Helvetica').fontSize(8).fillColor(SOFT).text(name!, x, sign + 15, { width: third - 16, height: 10, ellipsis: true });
    text('Date: ____ / ____ / ________', x, sign + 28);
  });
  rule(772);
  doc.font('Helvetica').fontSize(7.5).fillColor(SOFT);
  if (opens) text(`Next term opens on ${longDate(opens)}`, LEFT, 778);
  text(`${version ? `Version ${version}  ·  ` : ''}Printed ${longDate(printed)}  ·  Confidential`, LEFT, 778, { width: WIDTH, align: 'right' });

  if (!version) {
    doc.save().rotate(-38, { origin: [297, 400] }).font('Helvetica-Bold').fontSize(92).fillColor('#64748b').fillOpacity(0.13);
    doc.text('DRAFT', 60, 360, { width: 475, align: 'center', lineBreak: false }).restore().fillOpacity(1);
  }
}

function heading2(doc: PDFKit.PDFDocument, value: string, x: number, y: number) {
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(BRAND).text(value, x, y, { lineBreak: false });
}

/** One point for every term from the first result to the last, empty where there was none. */
export function timeline(reports: Pick<Report, 'year' | 'term' | 'mean'>[]) {
  const key = (r: { year: number; term: number }) => r.year * 3 + r.term - 1;
  const first = Math.min(...reports.map(key));
  return Array.from({ length: Math.max(...reports.map(key)) - first + 1 }, (_, i) => {
    const [year, term] = [Math.floor((first + i) / 3), ((first + i) % 3) + 1];
    return { label: `T${term} ${String(year).slice(2)}`, value: reports.find((r) => key(r) === first + i)?.mean ?? null };
  });
}

/** A line from 0 to 100. A term without a result leaves a gap. */
function graph(doc: PDFKit.PDFDocument, points: { label: string; value: number | null }[], x: number, y: number, width: number, height: number) {
  const left = x + 20;
  const bottom = y + height - 12;
  const at = (value: number) => bottom - (value / 100) * (bottom - y - 8);
  doc.font('Helvetica').fontSize(6.5).fillColor(SOFT);
  for (const value of [0, 50, 100]) {
    doc.text(String(value), x, at(value) - 3, { width: 16, align: 'right', lineBreak: false });
    doc.moveTo(left, at(value)).lineTo(x + width, at(value)).lineWidth(0.4).stroke(LINE);
  }
  const step = points.length > 1 ? (width - 44) / (points.length - 1) : 0;
  let previous: [number, number] | null = null;
  points.forEach((p, i) => {
    const px = left + 12 + i * step;
    doc.fillColor(SOFT).text(p.label, px - 14, bottom + 4, { width: 28, align: 'center', lineBreak: false });
    if (p.value === null) return void (previous = null);
    const here: [number, number] = [px, at(p.value)];
    if (previous) doc.moveTo(...previous).lineTo(...here).lineWidth(1.4).stroke(BRAND);
    previous = here;
  });
  points.forEach((p, i) => {
    if (p.value === null) return;
    const px = left + 12 + i * step;
    doc.circle(px, at(p.value), 2.2).fill(BRAND);
    if (points.length <= 6 || i === points.length - 1) doc.fillColor(INK).text(String(Math.round(p.value)), px - 10, at(p.value) - 10, { width: 20, align: 'center', lineBreak: false });
  });
}

/** Sends one A4 page for each student as a single PDF. */
export async function sendReportCards(res: Response, exam: FullExam, cards: Published[], history: Report[]) {
  const [school, next] = await Promise.all([getSettings(), db.term.findFirst({ where: { startsOn: { gt: exam.term.endsOn } }, orderBy: { startsOn: 'asc' } })]);
  const printed = toDay(new Date(Date.now() + 3 * 60 * 60 * 1000));
  const title = `Report cards, ${exam.stream.name}, Term ${exam.term.number} ${exam.term.year.year}`;
  const options = { size: 'A4', margins: { top: 0, bottom: 0, left: 0, right: 0 }, autoFirstPage: false, info: { Title: title, Author: school.schoolName } };
  await sendPdf(res, 'report-cards.pdf', options, (doc) => {
    for (const card of cards) {
      const past = history.filter((h) => h.studentId === card.report.studentId).sort((a, b) => a.year - b.year || a.term - b.term).slice(-11);
      doc.addPage();
      draw(doc, { school, exam, card, past, opens: next && toDay(next.startsOn), printed });
    }
  });
}

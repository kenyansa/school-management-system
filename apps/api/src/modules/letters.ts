import type { Response } from 'express';
import { formatKes } from '@school/shared';
import { sendPdf } from '../lib/pdf.ts';
import type { ClearanceView } from './clearance.ts';
import { getSettings } from './school.ts';

const longDate = (date: Date) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'Africa/Nairobi' }).format(date);
const M = 60;
const W = 595 - 2 * M;

async function letter(res: Response, filename: string, title: string, draw: (doc: PDFKit.PDFDocument) => void) {
  const school = await getSettings();
  await sendPdf(res, filename, { size: 'A4', margin: M, info: { Title: title, Author: school.schoolName } }, (doc) => {
    doc.font('Helvetica-Bold').fontSize(17).fillColor('#14532d').text(school.schoolName, { align: 'center' });
    doc.font('Helvetica').fontSize(9).fillColor('#475569').text([school.address, school.phone, school.email].filter(Boolean).join('  ·  ') || ' ', { align: 'center' });
    doc.moveDown(1.5).font('Helvetica-Bold').fontSize(13).fillColor('#0f172a').text(title, { align: 'center' }).moveDown(1.5);
    doc.font('Helvetica').fontSize(11);
    draw(doc);
  });
}

function rows(doc: PDFKit.PDFDocument, items: [string, string][]) {
  for (const [left, right] of items) {
    const y = doc.y;
    doc.text(right, M + W - 150, y, { width: 150, align: 'right' });
    doc.text(left, M, y, { width: W - 160 });
    doc.moveDown(0.4);
  }
}

export function sendReceipt(res: Response, p: { number: number; amount: number; receipt: string | null; paidAt: Date | null; student: { name: string; admissionNo: string; class: string | null }; items: { description: string; amount: number }[] }) {
  const number = `R-${String(p.number).padStart(6, '0')}`;
  return letter(res, `${number}.pdf`, 'Payment receipt', (doc) => {
    rows(doc, [['Receipt no.', number], ['Paid on', longDate(p.paidAt!)], ['Student', `${p.student.name}, ${p.student.admissionNo}`], ['M-Pesa code', p.receipt ?? 'Confirmed by M-Pesa']]);
    doc.moveDown();
    rows(doc, p.items.map((i) => [i.description, formatKes(i.amount)]));
    doc.moveDown(0.5).font('Helvetica-Bold');
    rows(doc, [['Total paid', formatKes(p.amount)]]);
    doc.moveDown().font('Helvetica').fontSize(9).fillColor('#475569').text('This is not a tax invoice.', M);
  });
}

export function sendClearanceLetter(res: Response, view: ClearanceView) {
  const { student: s, lines, decidedAt, decidedBy, owed } = view;
  const who = `${s.name}, admission number ${s.admissionNo}${s.class ? `, of ${s.class}` : ''}`;
  if (view.state === 'cleared') {
    return letter(res, `clearance-${s.admissionNo.replace(/\W/g, '-')}.pdf`, 'Clearance letter', (doc) => {
      doc.text(`This is to confirm that ${who}, has returned or settled everything on loan from this school, and has no pending business with the departments, the library or the clearance office.`, { lineGap: 3 }).moveDown();
      rows(doc, lines.map((l) => [l.name, 'Clear']));
      sign(doc, decidedBy, decidedAt);
    });
  }
  return letter(res, `statement-${s.admissionNo.replace(/\W/g, '-')}.pdf`, 'Statement of items outstanding', (doc) => {
    doc.text(`${who}, left the school with the following still outstanding:`, { lineGap: 3 }).moveDown();
    rows(doc, lines.filter((l) => l.state !== 'clear').flatMap((l): [string, string][] => (l.details.length ? l.details.map((d) => [`${l.name}: ${d.text}`, d.owed ? formatKes(d.owed) : 'To be returned']) : [[l.name, 'Not confirmed']])));
    doc.moveDown(0.5).font('Helvetica-Bold');
    rows(doc, [['Total to pay', formatKes(owed)]]);
    doc.font('Helvetica').moveDown().text('This is not a clearance letter. It does not affect the collection of national examination certificates.', M, doc.y, { width: W });
    sign(doc, decidedBy, decidedAt);
  });
}

function sign(doc: PDFKit.PDFDocument, by: string | null, at: Date | null) {
  doc.moveDown(4).font('Helvetica').fontSize(11);
  doc.text('______________________________', M).text(`${by ?? ''}, clearance office`).text(at ? longDate(at) : '');
}

import type { Response } from 'express';
import { code39 } from '../lib/code39.ts';
import { sendPdf } from '../lib/pdf.ts';
import { getSettings } from './school.ts';

const A4 = { width: 595.28, height: 841.89 };

/** One label for each copy, for A4 sheets of 24 (3 by 8, each 70 by 37 mm). */
export async function sendLabels(res: Response, title: string, numbers: string[]) {
  const { schoolName } = await getSettings();
  const w = A4.width / 3;
  const h = A4.height / 8;
  await sendPdf(res, `labels-${numbers[0]}.pdf`, { size: 'A4', margin: 0, autoFirstPage: false, info: { Title: `Labels: ${title}` } }, (doc) => {
    numbers.forEach((number, i) => {
      if (i % 24 === 0) doc.addPage();
      const x = (i % 3) * w;
      const y = Math.floor((i % 24) / 3) * h;
      const line = { width: w - 24, align: 'center', lineBreak: false, ellipsis: true } as const;
      doc.fillColor('#000').font('Helvetica').fontSize(7).text(schoolName, x + 12, y + 12, line);
      const stripes = code39(number);
      const units = stripes.reduce((a, b) => a + b, 0);
      // Ten narrow stripes of white on each side, or scanners can't find the start.
      const unit = Math.min(0.95, (w - 10) / (units + 20));
      let at = x + (w - units * unit) / 2;
      stripes.forEach((width, n) => {
        if (n % 2 === 0) doc.rect(at, y + 25, width * unit, 40);
        at += width * unit;
      });
      doc.fill('#000');
      doc.font('Helvetica-Bold').fontSize(11).text(number, x + 12, y + 69, line);
      doc.font('Helvetica').fontSize(7).text(title, x + 12, y + 84, line);
    });
  });
}

interface ListStudent { name: string; admissionNo: string; loans: { title: string; number: string }[] }
/** Who holds which textbook, with room for each student to sign. */
export async function sendBookList(res: Response, group: { name: string; teacher: string | null }, students: ListStudent[], printedOn: string) {
  const { schoolName } = await getSettings();
  const M = 40;
  const columns = [{ x: M, w: 24 }, { x: M + 24, w: 62 }, { x: M + 86, w: 140 }, { x: M + 226, w: 175 }, { x: M + 401, w: 114 }];
  const right = A4.width - M;
  await sendPdf(res, `textbooks-${group.name.replace(/\W+/g, '-')}.pdf`, { size: 'A4', margin: M, bufferPages: true, info: { Title: `Textbooks: ${group.name}` } }, (doc) => {
    const row = (y: number, cells: string[]) => cells.forEach((text, i) => doc.text(text, columns[i]!.x + 3, y, { width: columns[i]!.w - 6 }));
    const head = (y: number) => {
      doc.rect(M, y, right - M, 20).fill('#e7f0e9');
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9);
      row(y + 6, ['', 'Adm. no.', 'Student', 'Copy and title', 'Signature']);
      doc.font('Helvetica');
      return y + 20;
    };
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#14532d').text(schoolName).fontSize(12).fillColor('#0f172a').text(`Textbooks: ${group.name}`);
    const held = students.filter((s) => s.loans.length).length;
    doc.font('Helvetica').fontSize(9).fillColor('#475569').text(`${group.teacher ? `Teacher: ${group.teacher}  ·  ` : ''}${held} of ${students.length} students have a book  ·  ${printedOn}`);
    let y = head(doc.y + 10);
    students.forEach((s, i) => {
      const books = s.loans.map((l) => `${l.number}  ${l.title}`).join('\n') || 'None';
      const height = 12 + Math.max(doc.heightOfString(books, { width: columns[3]!.w - 6 }), doc.heightOfString(s.name, { width: columns[2]!.w - 6 }));
      if (y + height > A4.height - M - 20) {
        doc.addPage();
        y = head(M);
      }
      row(y + 6, [String(i + 1), s.admissionNo, s.name, books]);
      y += height;
      doc.moveTo(M, y).lineTo(right, y).lineWidth(0.5).stroke('#cbd5e1');
    });
    const { count } = doc.bufferedPageRange();
    for (let p = 0; p < count; p++) {
      doc.switchToPage(p);
      doc.fontSize(8).fillColor('#475569').text(`Page ${p + 1} of ${count}`, M, A4.height - M - 10, { width: right - M, align: 'right', lineBreak: false });
    }
  });
}

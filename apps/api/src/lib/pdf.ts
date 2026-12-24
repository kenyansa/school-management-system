import { join } from 'node:path';
import type { Response } from 'express';
import PDFDocument from 'pdfkit';

// The fonts built into PDF readers have no ũ or ĩ, which many Kenyan names need. These have, at the same widths.
const font = (name: string) => join(import.meta.dirname, `../../fonts/LiberationSans-${name}.ttf`);

/** Finishes a document before sending it, so a failure halfway is a clear error and not half a file. */
export async function sendPdf(res: Response, filename: string, options: PDFKit.PDFDocumentOptions, draw: (doc: PDFKit.PDFDocument) => void) {
  const doc = new PDFDocument({ ...options, font: font('Regular') });
  for (const name of ['Regular', 'Bold', 'Italic']) doc.registerFont(name, font(name));
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', resolve);
    doc.on('error', reject);
  });
  draw(doc);
  doc.end();
  await done;
  res.set('Content-Disposition', `inline; filename="${filename}"`);
  res.set('Cache-Control', 'private, no-store');
  res.type('application/pdf').send(Buffer.concat(chunks));
}

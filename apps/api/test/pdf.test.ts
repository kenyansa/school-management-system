import { inflateSync } from 'node:zlib';
import type { Response } from 'express';
import { expect, it } from 'vitest';
import { sendPdf } from '../src/lib/pdf.ts';

it("prints ũ and ĩ, which PDF's built-in fonts turn into other letters", async () => {
  let pdf: Buffer = Buffer.alloc(0);
  const res = { set: () => res, type: () => res, send: (b: Buffer) => (pdf = b) } as unknown as Response;
  await sendPdf(res, 'names.pdf', { size: 'A4' }, (doc) => {
    for (const style of ['Regular', 'Bold', 'Italic']) doc.font(style).text('Wanjirũ Gĩthĩnji');
  });
  const raw = pdf.toString('latin1');
  expect(raw).not.toContain('/Helvetica');
  // Each font says which letter each of its shapes stands for.
  const maps = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(([, body]) => {
    try {
      const text = inflateSync(Buffer.from(body!, 'latin1')).toString('latin1');
      return text.includes('begincmap') ? [text] : [];
    } catch {
      return [];
    }
  });
  expect(maps).toHaveLength(3);
  for (const map of maps) expect(map).toMatch(/0169[\s\S]*0129/);
});

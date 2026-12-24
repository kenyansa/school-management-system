import { parseCsv } from './csv.ts';
import type { Absence } from './grading.ts';

/** What a teacher types instead of a mark. */
export const absenceLetters: Record<string, Absence> = { A: 'unexcused', E: 'excused', N: 'not_taking' };

interface Part { id: string; name: string; maxMark: number }
interface Student { id: string; name: string; admissionNo: string }
export interface PastedMark { studentId: string; partId: string; score: number | null; absence: Absence | null }
export interface PastedMarks {
  marks: PastedMark[];
  /** Anything here means nothing may be saved. */
  problems: string[];
  /** Column headings that were not used, such as a name or a total. */
  ignored: string[];
  /** Students in the group who are not in the pasted rows. */
  missing: string[];
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const ADMISSION = new Set(['admissionno', 'admissionnumber', 'admno', 'admnumber', 'adm', 'admission']);
const MARK = /^\d{1,3}(\.\d{1,2})?$/;

/**
 * Reads marks copied from a spreadsheet: an admission number, then a mark for each part. With a heading row the columns
 * may be in any order. Rows are matched by admission number, never by their place in the list.
 */
export function readPastedMarks(text: string, parts: Part[], students: Student[]): PastedMarks {
  const result: PastedMarks = { marks: [], problems: [], ignored: [], missing: [] };
  const rows = parseCsv(text, '\t');
  const stop = (problem: string) => ({ ...result, problems: [problem] });
  if (rows.length === 0) return stop('There is nothing to read. Copy the cells in your spreadsheet, then paste them here');

  const partOf = (heading: string) => parts.find((p) => [plain(p.name), plain(p.name) + p.maxMark, `${plain(p.name)}outof${p.maxMark}`].includes(plain(heading)));
  const headings = rows[0]!;
  const hasHeadings = headings.some((h) => ADMISSION.has(plain(h)) || partOf(h));
  let admissionColumn = 0;
  let columns: { at: number; part: Part }[];
  if (hasHeadings) {
    admissionColumn = headings.findIndex((h) => ADMISSION.has(plain(h)));
    if (admissionColumn < 0) return stop('There is no column headed "Admission no."');
    columns = headings.flatMap((h, at) => { const part = partOf(h); return part ? [{ at, part }] : []; });
    if (columns.length === 0) return stop(`No column is headed ${parts.map((p) => `"${p.name}"`).join(' or ')}`);
    const twice = columns.find((c, i) => columns.findIndex((x) => x.part === c.part) !== i);
    if (twice) return stop(`Two columns are headed "${twice.part.name}"`);
    result.ignored = headings.filter((h, at) => h && at !== admissionColumn && !columns.some((c) => c.at === at));
  } else {
    const width = Math.max(...rows.map((r) => r.findLastIndex(Boolean) + 1));
    if (width !== parts.length + 1) return stop(`Without a heading row, paste exactly ${parts.length + 1} columns: admission number, ${parts.map((p) => p.name).join(', ')}. Or include the headings`);
    columns = parts.map((part, i) => ({ at: i + 1, part }));
  }

  // Spreadsheets turn 0901 into 901, so fall back to that when it can only mean one student.
  const bare = (no: string) => no.replace(/^0+/, '');
  const find = (no: string) => {
    const exact = students.find((s) => s.admissionNo.toUpperCase() === no.toUpperCase());
    const close = students.filter((s) => bare(s.admissionNo.toUpperCase()) === bare(no.toUpperCase()));
    return exact ?? (close.length === 1 ? close[0] : undefined);
  };
  const seen = new Set<string>();
  for (const row of hasHeadings ? rows.slice(1) : rows) {
    const no = row[admissionColumn] ?? '';
    const cells = columns.map((c) => ({ part: c.part, text: (row[c.at] ?? '').toUpperCase() }));
    if (!no) {
      if (cells.some((c) => c.text)) result.problems.push(`A row with ${cells.map((c) => c.text || 'nothing').join(', ')} has no admission number`);
      continue;
    }
    const student = find(no);
    if (!student) {
      result.problems.push(`${no} is not in this group`);
      continue;
    }
    if (seen.has(student.id)) result.problems.push(`${student.name}, ${student.admissionNo}, is there twice`);
    seen.add(student.id);
    for (const { part, text: cell } of cells) {
      if (!cell) continue;
      const absence = absenceLetters[cell];
      if (absence) result.marks.push({ studentId: student.id, partId: part.id, score: null, absence });
      else if (!MARK.test(cell)) result.problems.push(`${student.name}, ${part.name}: "${cell}" is not a mark`);
      else if (Number(cell) > part.maxMark) result.problems.push(`${student.name}, ${part.name}: ${cell} is more than ${part.maxMark}`);
      else result.marks.push({ studentId: student.id, partId: part.id, score: Number(cell), absence: null });
    }
  }
  result.missing = students.filter((s) => !seen.has(s.id)).map((s) => s.name);
  if (!result.marks.length && !result.problems.length) result.problems.push('There are no marks in those rows');
  return result;
}

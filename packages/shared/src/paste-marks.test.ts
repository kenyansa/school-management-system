import { expect, it } from 'vitest';
import { readPastedMarks } from './paste-marks.ts';

const parts = [{ id: 'mid', name: 'Mid-term test', maxMark: 40 }, { id: 'end', name: 'End of term exam', maxMark: 100 }];
const students = [{ id: 'a', name: 'Amina', admissionNo: '1001' }, { id: 'b', name: 'Brian', admissionNo: '1002' }, { id: 'd', name: 'Dennis', admissionNo: '0901' }];
const read = (...rows: string[]) => readPastedMarks(rows.join('\r\n'), parts, students);
const short = (r: ReturnType<typeof read>) => r.marks.map((m) => `${m.studentId} ${m.partId} ${m.score ?? m.absence}`);

it('matches by admission number, not by place, and leaves empty cells alone', () => {
  const r = read('1002\t20\t64.5', '1001\t\te');
  expect(short(r)).toEqual(['b mid 20', 'b end 64.5', 'a end excused']);
  expect(r).toMatchObject({ problems: [], missing: ['Dennis'] });
});

it('reads columns in any order from their headings, and names those it skips', () => {
  const r = read('Name\tEnd of term exam\tAdm. No.\tMID-TERM TEST /40\tTotal', 'Amina\t0\t1001\t31\t31');
  expect(short(r)).toEqual(['a end 0', 'a mid 31']);
  expect(r.ignored).toEqual(['Name', 'Total']);
});

it('finds 0901 after a spreadsheet dropped the zero, unless two students fit', () => {
  expect(short(read('901\t5\t6'))).toEqual(['d mid 5', 'd end 6']);
  const two = [...students, { id: 'x', name: 'Other', admissionNo: '00901' }];
  expect(readPastedMarks('901\t5\t6', parts, two).problems).toEqual(['901 is not in this group']);
});

it('lists every problem', () => {
  expect(read('1001\t41\t45,5', '1002\t-3\tabsent', '7777\t1\t1', '1001\t1\t1', '\t9\t9').problems).toEqual([
    'Amina, Mid-term test: 41 is more than 40', 'Amina, End of term exam: "45,5" is not a mark',
    'Brian, Mid-term test: "-3" is not a mark', 'Brian, End of term exam: "ABSENT" is not a mark',
    '7777 is not in this group', 'Amina, 1001, is there twice', 'A row with 9, 9 has no admission number',
  ]);
});

it('refuses to guess which column is which', () => {
  expect(read('1001\tAmina\t31\t64').problems[0]).toMatch(/exactly 3 columns/);
  expect(read('1001\t31').problems[0]).toMatch(/exactly 3 columns/);
  expect(read('Name\tMid-term test', 'Amina\t31').problems).toEqual(['There is no column headed "Admission no."']);
  expect(read('Adm\tMarks', '1001\t31').problems[0]).toMatch(/^No column is headed/);
  expect(read('Adm\tMid-term test\tMid term test', '1001\t31\t32').problems).toEqual(['Two columns are headed "Mid-term test"']);
  expect(read('').problems[0]).toMatch(/nothing to read/);
});

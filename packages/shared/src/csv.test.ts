import { expect, it } from 'vitest';
import { parseCsv, toCsv } from './csv.ts';

it('reads quotes, commas and blank lines', () => {
  expect(parseCsv('\uFEFFa,b\r\n"Otieno, ""J""",2\n\n')).toEqual([['a', 'b'], ['Otieno, "J"', '2']]);
});
it('never writes a formula', () => {
  expect(toCsv([['=1+1', -5, 'a,b', null]])).toBe(`'=1+1,-5,"a,b",`);
});

import { expect, it } from 'vitest';
import { dueDate, percentOf, schoolDaysLate } from './dates.ts';

it('B1: lends for 14 days, and skips closed days', () => {
  expect(dueDate('2027-02-01', 14)).toBe('2027-02-15');
  expect(dueDate('2027-02-06', 14)).toBe('2027-02-22'); // a Saturday
  expect(dueDate('2027-02-01', 14, ['2027-02-15'])).toBe('2027-02-16');
});
it('B2: counts school days late', () => {
  expect(schoolDaysLate('2027-02-12', '2027-02-17') * 5).toBe(15);
  expect(schoolDaysLate('2027-02-12', '2027-02-12')).toBe(0);
});
it('B5: charges a share, rounded to a shilling', () => expect(percentOf(780, 50)).toBe(390));

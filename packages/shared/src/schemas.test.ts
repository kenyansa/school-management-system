import { expect, it } from 'vitest';
import { phone } from './schemas.ts';

it.each([['0712 345 678', '254712345678'], ['+254110000000', '254110000000'], ['254712345678', '254712345678']])('reads %s', (typed, stored) => {
  expect(phone.parse(typed)).toBe(stored);
});
it.each(['0812345678', '071234567', 'abc'])('refuses %s', (typed) => {
  expect(phone.safeParse(typed).success).toBe(false);
});

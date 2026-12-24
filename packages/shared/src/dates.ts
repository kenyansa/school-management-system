/** Calendar days are plain `YYYY-MM-DD` text, so they compare with < and never shift time zone. */
export function addDays(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function isOpenDay(day: string, closed: readonly string[] = []) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !closed.includes(day);
}

/** A deadline on a closed day moves to the next open day. */
export function dueDate(from: string, days: number, closed: readonly string[] = []) {
  let due = addDays(from, days);
  while (!isOpenDay(due, closed)) due = addDays(due, 1);
  return due;
}

/** School days after the deadline, up to and including the day of return. */
export function schoolDaysLate(due: string, returned: string, closed: readonly string[] = []) {
  let late = 0;
  for (let day = addDays(due, 1); day <= returned; day = addDays(day, 1)) if (isOpenDay(day, closed)) late++;
  return late;
}

export const percentOf = (amount: number, percent: number) => Math.round((amount * percent) / 100);
export const formatKes = (amount: number) => `KES ${amount.toLocaleString('en-KE')}`;

/**
 * Expiration groups of the option board: "2 DEC 26 (6) 100 (Weeklys)".
 *
 * Kind, by US equity-option convention:
 *  - Monthly   — the standard monthly: the third Friday of the month (or the
 *                Thursday before it when that Friday is an exchange holiday);
 *  - Quarterlys — the last business day of March, June, September, December
 *                (when that is not also the monthly);
 *  - Weeklys   — every other date (weeklies, Monday/Wednesday dailies …).
 */
export type ExpirationKind = 'Weeklys' | 'Monthly' | 'Quarterlys';

const MONTHS: Record<string, number> = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };

/** "3 DEC 26" → UTC midnight of that date, or null. */
export function parseBoardExpiration(label: string): Date | null {
  const parts = String(label || '').trim().split(/\s+/);
  if (parts.length < 3) return null;
  const month = MONTHS[parts[1].toUpperCase()];
  const day = Number(parts[0]);
  const year = 2000 + Number(parts[2]);
  if (month === undefined || !Number.isInteger(day) || !Number.isInteger(year)) return null;
  return new Date(Date.UTC(year, month, day));
}

const thirdFriday = (year: number, month: number) => {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return 1 + ((5 - first + 7) % 7) + 14;
};

const lastBusinessDay = (year: number, month: number) => {
  let day = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  while ([0, 6].includes(new Date(Date.UTC(year, month, day)).getUTCDay())) day -= 1;
  return day;
};

export function expirationKind(date: Date): ExpirationKind {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const monthly = thirdFriday(year, month);
  // Thursday before a holiday Friday (e.g. Good Friday) still settles the monthly.
  if (day === monthly || (day === monthly - 1 && date.getUTCDay() === 4)) return 'Monthly';
  if ([2, 5, 8, 11].includes(month) && day === lastBusinessDay(year, month)) return 'Quarterlys';
  return 'Weeklys';
}

/** Calendar days from today (local date) to the expiration, never negative. */
export function daysToExpiration(date: Date, now = new Date()): number {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((date.getTime() - today) / 86_400_000));
}

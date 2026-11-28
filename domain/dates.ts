const MONTHS: Record<string, number> = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
  JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11
};

export function expirationToDate(expiration: string): Date | null {
  if (!expiration || expiration === 'PERPETUAL') return null;
  const parts = expiration.trim().split(/\s+/);
  if (parts.length !== 3) return null;
  const day = Number(parts[0]);
  const month = MONTHS[parts[1].toUpperCase()];
  const rawYear = Number(parts[2]);
  const year = rawYear < 100 ? 2000 + rawYear : rawYear;
  if (!Number.isFinite(day) || month === undefined || !Number.isFinite(year)) return null;
  const date = new Date(Date.UTC(year, month, day, 21, 0, 0));
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Calendar days from today (the user's local date) to the expiration date —
 * the count brokers show next to an expiration ("2 DEC 26 (6)") and the one
 * the option board, the workspace and the tools all use. Comparing calendar
 * dates, not instants, keeps it from shifting by a day with the time zone or
 * the time of day.
 */
export function daysToExpiration(expiration: string, now = new Date()): number {
  const date = expirationToDate(expiration);
  if (!date) return 0;
  const expiry = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((expiry - today) / 86_400_000));
}

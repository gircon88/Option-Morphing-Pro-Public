import { describe, expect, it } from 'vitest';
import { formatDataTime, newYorkOffsetMinutes, parseCboeTimestamp } from './marketTime';

describe('market data time', () => {
  it('reads CBOE timestamps as New York time, winter and summer', () => {
    const late = Date.UTC(2026, 11, 31);
    expect(parseCboeTimestamp('2026-11-27 14:35:12', late)).toBe(Date.UTC(2026, 10, 27, 19, 35, 12));
    expect(parseCboeTimestamp('2026-07-01 09:30:00', late)).toBe(Date.UTC(2026, 6, 1, 13, 30, 0));
    expect(newYorkOffsetMinutes(Date.UTC(2026, 0, 15))).toBe(-300);
    expect(newYorkOffsetMinutes(Date.UTC(2026, 6, 15))).toBe(-240);
  });

  it('takes the digits as UTC when New York time would put delayed data in the future', () => {
    // 15:07 read as New York is 20:07 UTC — five hours after "now" (15:22 UTC).
    const now = Date.UTC(2026, 10, 27, 15, 22, 0);
    expect(parseCboeTimestamp('2026-11-27 15:07:00', now)).toBe(Date.UTC(2026, 10, 27, 15, 7, 0));
    // 10:07 read as New York is 15:07 UTC, 15 minutes ago: kept as New York time.
    expect(parseCboeTimestamp('2026-11-27 10:07:00', now)).toBe(Date.UTC(2026, 10, 27, 15, 7, 0));
    expect(parseCboeTimestamp('2026-11-27T15:07:00Z', now)).toBe(Date.UTC(2026, 10, 27, 15, 7, 0));
  });

  it('refuses what is not a timestamp', () => {
    expect(parseCboeTimestamp(undefined)).toBeNull();
    expect(parseCboeTimestamp('yesterday')).toBeNull();
  });

  it('formats hours, minutes and seconds', () => {
    expect(formatDataTime(null)).toBe('—:—:—');
    expect(formatDataTime(new Date(2026, 10, 27, 9, 5, 7).getTime())).toMatch(/^09:05:07$/);
  });
});

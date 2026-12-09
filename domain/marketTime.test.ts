import { describe, expect, it } from 'vitest';
import { formatDataTime, newYorkOffsetMinutes, parseCboeTimestamp } from './marketTime';

describe('market data time', () => {
  it('reads CBOE timestamps as UTC (they match the file\'s Last-Modified in GMT)', () => {
    // 9 Dec 2026: "2026-12-09 17:17:15" with Last-Modified 17:17:35 GMT.
    expect(parseCboeTimestamp('2026-12-09 17:17:15')).toBe(Date.UTC(2026, 11, 9, 17, 17, 15));
    expect(parseCboeTimestamp('2026-07-01 13:30:00')).toBe(Date.UTC(2026, 6, 1, 13, 30, 0));
    expect(parseCboeTimestamp('2026-11-27T15:07:00Z')).toBe(Date.UTC(2026, 10, 27, 15, 7, 0));
  });

  it('a file stuck for hours keeps its real age', () => {
    // The stuck file of 9 Dec read in the afternoon: 12:33 UTC, not shifted towards "now".
    expect(parseCboeTimestamp('2026-12-09 12:33:27')).toBe(Date.UTC(2026, 11, 9, 12, 33, 27));
  });

  it('knows the New York offset, winter and summer', () => {
    expect(newYorkOffsetMinutes(Date.UTC(2026, 0, 15))).toBe(-300);
    expect(newYorkOffsetMinutes(Date.UTC(2026, 6, 15))).toBe(-240);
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

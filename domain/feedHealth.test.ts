import { describe, expect, it } from 'vitest';
import { feedHealth, usSessionOpen } from './feedHealth';

// Wednesday 9 Dec 2026: New York is UTC−5.
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 9, h, m));

describe('feed health', () => {
  it('knows the US regular session', () => {
    expect(usSessionOpen(at(14, 29))).toBe(false); // 9:29 New York
    expect(usSessionOpen(at(14, 30))).toBe(true);
    expect(usSessionOpen(at(20, 59))).toBe(true); // 15:59
    expect(usSessionOpen(at(21, 0))).toBe(false); // 16:00
    expect(usSessionOpen(new Date(Date.UTC(2026, 11, 12, 16)))).toBe(false); // Saturday
  });

  it('the stuck file of 9 Dec: pre-market time and almost no quotes in the session', () => {
    const health = feedHealth(at(12, 33).getTime(), 219, 13086, at(17, 17));
    expect(health.stale).toBe(true);
    expect(health.reason).toMatch(/^data from /);
  });

  it('a normally delayed board is fine', () => {
    expect(feedHealth(at(17, 2).getTime(), 11856, 12668, at(17, 17)).stale).toBe(false);
  });

  it('a fresh file with almost no quotes is stale in the session', () => {
    expect(feedHealth(at(17, 10).getTime(), 219, 13086, at(17, 17))).toEqual({ stale: true, reason: 'almost no quotes' });
  });

  it('outside the session old data is normal', () => {
    expect(feedHealth(at(21, 15).getTime(), 0, 13086, at(23, 0)).stale).toBe(false);
  });

  it('no data time in the session is stale', () => {
    expect(feedHealth(null, 100, 100, at(17, 17)).stale).toBe(true);
  });
});

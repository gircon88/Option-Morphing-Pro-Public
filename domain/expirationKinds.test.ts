import { describe, expect, it } from 'vitest';
import { daysToExpiration, expirationKind, parseBoardExpiration } from './expirationKinds';

const kind = (label: string) => expirationKind(parseBoardExpiration(label)!);

describe('expiration groups', () => {
  it('parses the board labels', () => {
    expect(parseBoardExpiration('2 DEC 26')?.toISOString().slice(0, 10)).toBe('2026-12-02');
    expect(parseBoardExpiration('nonsense')).toBeNull();
  });

  it('names the kinds the way the reference board does', () => {
    expect(kind('2 DEC 26')).toBe('Weeklys');
    expect(kind('18 DEC 26')).toBe('Monthly');   // third Friday
    expect(kind('31 DEC 26')).toBe('Quarterlys'); // last business day of Q4
    expect(kind('15 JAN 27')).toBe('Monthly');
    expect(kind('19 MAR 27')).toBe('Monthly');
    expect(kind('31 MAR 27')).toBe('Quarterlys');
    expect(kind('8 JAN 27')).toBe('Weeklys');
  });

  it('counts calendar days to expiration', () => {
    expect(daysToExpiration(parseBoardExpiration('2 DEC 26')!, new Date(2026, 10, 26, 21))).toBe(6);
    expect(daysToExpiration(parseBoardExpiration('27 NOV 26')!, new Date(2026, 10, 26, 21))).toBe(1);
  });
});

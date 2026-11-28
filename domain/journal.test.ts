import { describe, expect, it } from 'vitest';
import { OptionType } from '../types';
import { closingPrice, describeLegs, formatJournalDate, journalStats, journalTables, legsPnl, openCost, parseJournalDate, realizedPnl, type JournalTrade } from './journal';

const spread = (exitLong: number, exitShort: number, name = 'Bull call'): JournalTrade => ({
  id: name + exitLong, symbol: 'QQQ', portfolio: 1, name, openedAt: '2026-11-01T10:00:00Z', closedAt: '2026-11-11T10:00:00Z',
  status: 'closed', commission: 2, notes: '',
  legs: [
    { type: OptionType.CALL, side: 'BUY', quantity: 1, strike: 500, expiration: '18 DEC 26', entry: 5, exit: exitLong },
    { type: OptionType.CALL, side: 'SELL', quantity: 1, strike: 510, expiration: '18 DEC 26', entry: 2, exit: exitShort },
  ],
});

describe('journal', () => {
  it('costs and P/L of a debit spread', () => {
    const t = spread(8, 3);
    expect(openCost(t.legs)).toBe(300);
    expect(legsPnl(t.legs, [8, 3])).toBe(200);
    expect(realizedPnl(t)).toBe(198);
    expect(legsPnl(t.legs, [8, null])).toBeNull();
    expect(realizedPnl({ ...t, status: 'open' })).toBeNull();
  });

  it('closes a long at the bid and a short at the ask', () => {
    expect(closingPrice('BUY', { bid: 1, ask: 1.2 })).toBe(1);
    expect(closingPrice('SELL', { bid: 1, ask: 1.2 })).toBe(1.2);
    expect(closingPrice('BUY', { bid: 0, ask: 0, last: 0.5 })).toBe(0.5);
    expect(closingPrice('SELL', null)).toBeNull();
  });

  it('statistics', () => {
    const s = journalStats([spread(8, 3), spread(3, 1, 'Bull call'), spread(4, 1, 'Condor'), { ...spread(1, 1), id: 'o', status: 'open' }]);
    expect(s.closed).toBe(3);
    expect(s.open).toBe(1);
    expect(s.wins).toBe(1);
    expect(s.total).toBe(198 - 102 - 2);
    expect(s.winRate).toBeCloseTo(100 / 3);
    expect(s.profitFactor).toBeCloseTo(198 / 104);
    expect(s.avgDays).toBeCloseTo(10);
    expect(s.byName[0]).toEqual({ name: 'Bull call', trades: 2, total: 96, winRate: 50 });
  });

  it('describes the legs', () => {
    expect(describeLegs(spread(1, 1).legs)).toBe('+1 C 500 / −1 C 510 · 18 DEC 26');
  });
});


describe('journal dates and export', () => {
  it('reads and writes DD.MM.YYYY, keeping the time of day', () => {
    const iso = parseJournalDate('05.03.2026', new Date(2026, 0, 1, 15, 30).toISOString())!;
    expect(new Date(iso).getHours()).toBe(15);
    expect(formatJournalDate(iso)).toBe('05.03.2026');
    expect(parseJournalDate('31.02.2026')).toBeNull();
    expect(parseJournalDate('2026-03-05')).toBeNull();
  });

  it('tables: a row per trade and per leg', () => {
    const t = journalTables([spread(8, 3)]);
    expect(t.trades.length).toBe(2);
    expect(t.trades[1][10]).toBe(198);
    expect(t.legs.length).toBe(3);
    expect(t.legs[1][12]).toBe(300);
    expect(t.stats.find(r => r[0] === 'Realized P/L')?.[1]).toBe(198);
  });
});

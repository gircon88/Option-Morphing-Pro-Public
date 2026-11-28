import { describe, expect, it } from 'vitest';
import { OptionType, PricingModel, type OptionLeg } from '../types';
import { buildAiPrompt, buildPortfolioReport, type MarketContext } from './aiPrompt';

const NOW = new Date('2026-11-28T12:00:00');
const leg = (patch: Partial<OptionLeg>): OptionLeg => ({
  id: Math.random().toString(36).slice(2), symbol: 'QQQ', type: OptionType.CALL, strike: 500, expiration: '18 DEC 26',
  side: 'BUY', quantity: 1, price: 10, iv: 20, isLocked: false, isActive: true, portfolio: 1, ...patch,
});
const ctx = { spot: 500, ivPct: 20, rate: 4, dividend: 0, model: PricingModel.BLACK_SCHOLES, now: NOW };

const MARKET: MarketContext = {
  symbol: 'QQQ', spot: 500, dataTime: '28.11.2026 11:45:00', source: 'CBOE', today: '28.11.2026', rate: 4, dividend: 0,
  pricingIv: 20, iv30: 20, hv20: 16, hv60: 18, ivRank: 42, ivPercentile: 55, ivHistoryDays: 30,
  expiries: [{ expiration: '18 DEC 26', dte: 20, atmIv: 19.5, rr25: -3.2, bf25: 0.8, expectedMove: 22.5, straddle: 18, pcOi: 1.3, maxPain: 495, callWall: 520, putWall: 480, atmSpreadPct: 1.2 }],
  term: { shape: 'contango', points: [
    { expiration: '5 DEC 26', dte: 7, atmIv: 18, forward: null, event: false },
    { expiration: '18 DEC 26', dte: 20, atmIv: 19.5, forward: 20.3, event: false },
  ] },
};

describe('portfolio report', () => {
  it('a bull call spread: debit, positive delta, break-even between the strikes, capped tails', () => {
    const report = buildPortfolioReport(1, [
      leg({ strike: 500, price: 12 }),
      leg({ strike: 520, side: 'SELL', price: 5 }),
    ], ctx);
    expect(report.netCost).toBeCloseTo(-700, 6);
    expect(report.greeks!.delta).toBeGreaterThan(0);
    expect(report.breakEvens).toHaveLength(1);
    expect(report.breakEvens[0]).toBeCloseTo(507, 0);
    expect(report.maxProfit).toBeCloseTo(1300, 0);
    expect(report.maxLoss).toBeCloseTo(-700, 0);
    expect(report.tailUp).toBeCloseTo(1300, 6);
    expect(report.tailDown).toBeCloseTo(-700, 6);
    expect(report.scenarios.map(s => s.label)).toEqual(['−2σ', '−1σ', '0', '+1σ', '+2σ']);
    expect(report.horizonLabel).toBe('18 DEC 26');
    expect(report.multiExpiry).toBe(false);
  });

  it('a short put in the money is flagged, a long one is not; inactive legs are left out', () => {
    const report = buildPortfolioReport(2, [
      leg({ type: OptionType.PUT, strike: 520, side: 'SELL', price: 25 }),
      leg({ type: OptionType.PUT, strike: 530, side: 'BUY', price: 32 }),
      leg({ type: OptionType.CALL, strike: 400, isActive: false }),
    ], ctx);
    expect(report.legs).toHaveLength(2);
    expect(report.shortItm).toEqual(['PUT 520 18 DEC 26']);
  });

  it('long vega gains when IV rises; slices join the scenario table in price order', () => {
    const report = buildPortfolioReport(1, [leg({ strike: 500, price: 12 }), leg({ type: OptionType.PUT, strike: 500, price: 11 })], { ...ctx, slices: [530, 470] });
    expect(report.ivUp!).toBeGreaterThan(0);
    expect(report.ivDown!).toBeLessThan(0);
    expect(report.greeks!.theta).toBeLessThan(0);
    const prices = report.scenarios.map(s => s.price);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
    expect(report.scenarios.filter(s => s.label === 'slice').map(s => s.price)).toEqual([470, 530]);
  });

  it('without a price there are no greeks or scenarios, only the legs and the cash flow', () => {
    const report = buildPortfolioReport(1, [leg({ price: 12 })], { ...ctx, spot: null });
    expect(report.greeks).toBeNull();
    expect(report.scenarios).toEqual([]);
    expect(report.netCost).toBeCloseTo(-1200, 6);
    expect(report.legs[0].theo).toBeNull();
  });

  it('a calendar is marked as several expirations, horizon = the nearest', () => {
    const report = buildPortfolioReport(1, [
      leg({ side: 'SELL', expiration: '18 DEC 26', price: 8 }),
      leg({ expiration: '15 JAN 27', price: 14 }),
    ], ctx);
    expect(report.multiExpiry).toBe(true);
    expect(report.horizonLabel).toBe('18 DEC 26');
  });

  it('a stock leg counts 1 delta per share and has no strike or expiration', () => {
    const report = buildPortfolioReport(1, [leg({ type: OptionType.STOCK, quantity: 100, price: 490, strike: 0, expiration: '' })], ctx);
    expect(report.greeks!.delta).toBe(100);
    expect(report.openPnl).toBeCloseTo(1000, 6);
    expect(report.legs[0].theo).toBe(500);
  });
});

describe('prompt text', () => {
  const portfolios = [
    buildPortfolioReport(1, [leg({ strike: 500, price: 12 }), leg({ strike: 520, side: 'SELL', price: 5 })], ctx),
    buildPortfolioReport(3, [leg({ type: OptionType.PUT, strike: 480, side: 'SELL', price: 4, portfolio: 3 })], ctx),
  ];

  it('Russian by default carries the context, each portfolio, the market and the task', () => {
    const text = buildAiPrompt({ market: MARKET, portfolios }, 'risk', 'ru');
    expect(text).toContain('# Анализ опционной позиции: QQQ');
    expect(text).toContain('Ответь на русском языке.');
    expect(text).toContain('28.11.2026 11:45:00');
    expect(text).toContain('задержка до ~15 минут');
    expect(text).toContain('## Портфель P1');
    expect(text).toContain('## Портфель P3');
    expect(text).toContain('| Продажа | 1 | CALL | 520.00 | 18 DEC 26 |');
    expect(text).toContain('−$700 (дебет)');
    expect(text).toContain('+$400 (кредит)');
    expect(text).toContain('HV20 / HV60 (историческая волатильность): 16.0% / 18.0%');
    expect(text).toContain('IV30 / HV20: 1.25');
    expect(text).toContain('**Временная структура IV: контанго**');
    expect(text).toContain('| 18 DEC 26 | 20 | 19.5% | −3.2 | +0.8 | ±$22.50 | $18.00 | 1.30 | $495.00 | $520.00 | $480.00 | 1.2% |');
    expect(text).toContain('**критический** разбор риска');
    expect(text).toContain('не торговая рекомендация');
    expect(text).not.toContain('undefined');
    expect(text).not.toContain('NaN');
  });

  it('templates change only the task; English switches every heading', () => {
    const compare = buildAiPrompt({ market: MARKET, portfolios }, 'compare', 'ru');
    expect(compare).toContain('Сравни портфели');
    expect(compare).not.toContain('**критический** разбор');
    const en = buildAiPrompt({ market: MARKET, portfolios }, 'explain', 'en');
    expect(en).toContain('# Options position review: QQQ');
    expect(en).toContain('## Portfolio P3');
    expect(en).toContain('Explain in plain words');
    expect(en).not.toMatch(/[А-Яа-я]/);
  });

  it('missing market figures are dashes, not numbers made up', () => {
    const bare: MarketContext = { ...MARKET, spot: null, dataTime: null, iv30: null, hv20: null, hv60: null, ivRank: null, ivPercentile: null, ivHistoryDays: 0, expiries: [], term: null };
    const text = buildAiPrompt({ market: bare, portfolios: [buildPortfolioReport(1, [leg({})], { ...ctx, spot: null })] }, 'risk', 'ru');
    expect(text).toContain('Цена базового актива: **—**');
    expect(text).toContain('нет истории (копится локально)');
    expect(text).toContain('Нет текущей цены — греки и сценарии не рассчитаны.');
    expect(text).not.toContain('IV30 / HV20');
    expect(text).not.toContain('Временная структура');
    expect(text).not.toContain('NaN');
  });
});

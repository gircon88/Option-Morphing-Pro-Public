import { describe, expect, it } from 'vitest';
import { OptionChainData, OptionType } from '../types';
import catalogJson from '../strategies/catalog.json';
import {
  EMPTY_FILTER,
  StrategyCatalogData,
  buildStrategy,
  isBuildable,
  matchesFilter,
  modelShape,
  netCost,
  parseVariantLegs,
  pickStrategyExpirations,
  previewCurves,
  strategyPlan,
} from './strategyCatalog';

const catalog = catalogJson as unknown as StrategyCatalogData;
const byNo = (no: number) => catalog.strategies.find(s => s.no === no)!;

function chain(expiration: string, strikes: number[], spot: number): OptionChainData {
  const quote = (intrinsic: number, k: number) => {
    const mid = Math.max(0.05, intrinsic + 2 * Math.exp(-Math.abs(k - spot) / 6));
    return { strike: k, bid: +(mid - 0.05).toFixed(2), ask: +(mid + 0.05).toFixed(2), last: mid, vol: 0, iv: 0.2 };
  };
  return {
    expiration,
    timestamp: 0,
    source: 'test',
    calls: strikes.map(k => quote(Math.max(0, spot - k), k)),
    puts: strikes.map(k => quote(Math.max(0, k - spot), k)),
  };
}

const range = (from: number, to: number, step: number) => {
  const out: number[] = [];
  for (let k = from; k <= to + 1e-9; k += step) out.push(+k.toFixed(4));
  return out;
};

const pricing = {
  modelPrice: () => 1.23,
  modelDelta: (type: OptionType) => (type === OptionType.CALL ? 0.5 : -0.5),
};

describe('strategy catalog: variant text', () => {
  it('parses legs, ratios, letters and the underlying', () => {
    expect(parseVariantLegs('1. Лонг колл А, шорт 2 колл В, лонг колл С. (железная бабочка или альбатрос)')).toEqual([
      { type: OptionType.CALL, side: 'BUY', ratio: 1, slot: 'A' },
      { type: OptionType.CALL, side: 'SELL', ratio: 2, slot: 'B' },
      { type: OptionType.CALL, side: 'BUY', ratio: 1, slot: 'C' },
    ]);
    expect(parseVariantLegs('3. Шорт колл А. лонг пут В. лонг базовый актив')).toEqual([
      { type: OptionType.CALL, side: 'SELL', ratio: 1, slot: 'A' },
      { type: OptionType.PUT, side: 'BUY', ratio: 1, slot: 'B' },
      { type: OptionType.STOCK, side: 'BUY', ratio: 1 },
    ]);
    // Latin letters and the workbook's «копл» typo.
    expect(parseVariantLegs('2. шорт колл А, лонг 2 колл В, шорт копл С.')?.map(l => l.slot)).toEqual(['A', 'B', 'C']);
    expect(parseVariantLegs('Шорт 2 пут А, Лонг колл B, Шорт базовый актив.')?.[1]).toEqual({ type: OptionType.CALL, side: 'BUY', ratio: 1, slot: 'B' });
    expect(parseVariantLegs('2. Лонг 2 пут А, лонг базовый актив.')?.[1]).toEqual({ type: OptionType.STOCK, side: 'BUY', ratio: 1 });
    expect(parseVariantLegs('1. Шорт колл, лонг базовый актив.')?.[0].slot).toBe('A');
  });

  it('leaves prose and unchecked ideas unbuilt', () => {
    expect(parseVariantLegs('4. ПРОВЕРИТЬ: Покупка ближнего колла, продажа дальнего колла')).toBeNull();
    expect(parseVariantLegs('Продажа ближних коллов и покупка дальних коллов с одним страйком в пропорции.')).toBeNull();
  });

  it('links «Эквивалентная позиция» to the strategy it names', () => {
    const plan = strategyPlan(byNo(3), catalog.strategies);
    expect(plan.variants[1].legs).toBeNull();
    expect(plan.variants[1].ref).toBe(2);
    expect(strategyPlan(byNo(6), catalog.strategies).variants[2].ref).toBe(1);
  });
});

describe('strategy catalog: the workbook', () => {
  it('has all 47 strategies with their overview', () => {
    expect(catalog.strategies.map(s => s.no)).toEqual(range(1, 47, 1));
    expect(byNo(15).overview.name).toMatch(/Бабочка/);
    expect(catalog.general).toEqual([]);
  });

  it('places every strike letter a variant uses', () => {
    for (const strategy of catalog.strategies) {
      const plan = strategyPlan(strategy, catalog.strategies);
      for (const variant of plan.variants) {
        for (const leg of variant.legs ?? []) {
          if (leg.type === OptionType.STOCK) continue;
          expect(plan.slots[leg.slot!], `strategy ${strategy.no}: ${variant.label}`).toBeDefined();
        }
      }
    }
  });

  it('builds every buildable variant of every strategy on a board', () => {
    const near = chain('18 DEC 26', range(80, 120, 1), 100.3);
    const far = chain('15 JAN 27', range(80, 120, 1), 100.3);
    let built = 0;
    for (const strategy of catalog.strategies) {
      const plan = strategyPlan(strategy, catalog.strategies);
      for (const variant of plan.variants.filter(v => v.legs)) {
        const result = buildStrategy(plan, variant, {
          spot: 100.3, width: plan.defaultWidth, shift: 0, lots: 1,
          near: { expiration: near.expiration, chain: near },
          far: plan.expirations === 'calendar' ? { expiration: far.expiration, chain: far } : null,
          ...pricing,
        });
        expect(result.legs.length, `strategy ${strategy.no}: ${variant.label}`).toBe(variant.legs!.length);
        built += 1;
      }
    }
    expect(built).toBeGreaterThan(120);
    const buildable = catalog.strategies.filter(s => isBuildable(strategyPlan(s, catalog.strategies))).map(s => s.no);
    expect(buildable).not.toContain(39);
    expect(buildable).toContain(46);
    expect(buildable.length).toBe(42);
  });
});

describe('strategy catalog: expirations', () => {
  const list = ['27 NOV 26', '4 DEC 26', '18 DEC 26', '31 DEC 26', '15 JAN 27', '19 FEB 27'];
  const now = new Date(2026, 10, 27, 10, 0);

  it('builds on the nearest monthly, calendars add the next monthly', () => {
    expect(pickStrategyExpirations(list, 'single', now)).toEqual({ near: '18 DEC 26', far: null });
    expect(pickStrategyExpirations(list, 'calendar', now)).toEqual({ near: '18 DEC 26', far: '15 JAN 27' });
  });

  it('0DTE takes the nearest expiration, today included', () => {
    expect(pickStrategyExpirations(list, 'nearest', now)).toEqual({ near: '27 NOV 26', far: null });
  });

  it('without a monthly falls back to the nearest expiration a week out', () => {
    expect(pickStrategyExpirations(['27 NOV 26', '1 DEC 26', '8 DEC 26', '10 DEC 26'], 'calendar', now))
      .toEqual({ near: '8 DEC 26', far: '10 DEC 26' });
  });
});

describe('strategy catalog: building', () => {
  const near = chain('18 DEC 26', range(90, 110, 1), 100.2);
  const base = { spot: 100.2, width: 2, shift: 0, lots: 1, near: { expiration: '18 DEC 26', chain: near }, ...pricing };

  it('puts A/B/C N strikes apart around ATM, sells at bid and buys at ask', () => {
    const plan = strategyPlan(byNo(15), catalog.strategies);
    const result = buildStrategy(plan, plan.variants[0], base);
    expect(result.strikes).toEqual({ A: 98, B: 100, C: 102 });
    expect(result.legs.map(l => [l.side, l.quantity, l.type, l.strike])).toEqual([
      ['BUY', 1, OptionType.CALL, 98], ['SELL', 2, OptionType.CALL, 100], ['BUY', 1, OptionType.CALL, 102],
    ]);
    const call100 = near.calls.find(c => c.strike === 100)!;
    expect(result.legs[1].price).toBe(call100.bid);
    expect(result.legs[0].priceSource).toBe('ask');
    expect(result.warnings).toEqual([]);
  });

  it('shifts the centre, multiplies by lots and sizes stock in shares', () => {
    const plan = strategyPlan(byNo(1), catalog.strategies);
    const result = buildStrategy(plan, plan.variants[0], { ...base, width: 3, shift: 1, lots: 2 });
    expect(result.legs).toEqual([
      expect.objectContaining({ type: OptionType.CALL, side: 'SELL', quantity: 2, strike: 104 }),
      expect.objectContaining({ type: OptionType.STOCK, side: 'BUY', quantity: 200, price: 100.2 }),
    ]);
  });

  it('measures the 0DTE spread width in points', () => {
    const spx = chain('27 NOV 26', range(4400, 4600, 5), 4502);
    const plan = strategyPlan(byNo(47), catalog.strategies);
    const result = buildStrategy(plan, plan.variants[0], { ...base, spot: 4502, width: plan.defaultWidth, near: { expiration: '27 NOV 26', chain: spx } });
    expect(result.legs.map(l => [l.side, l.strike])).toEqual([['SELL', 4500], ['BUY', 4505]]);
  });

  it('hedges the delta with stock', () => {
    const plan = strategyPlan(byNo(36), catalog.strategies);
    const result = buildStrategy(plan, plan.variants[0], base);
    expect(result.legs[1]).toEqual(expect.objectContaining({ type: OptionType.STOCK, side: 'SELL', quantity: 50 }));
  });

  it('a calendar needs its far board', () => {
    const plan = strategyPlan(byNo(13), catalog.strategies);
    const result = buildStrategy(plan, plan.variants[0], { ...base, far: null });
    expect(result.legs).toEqual([]);
    expect(result.warnings.join(' ')).toMatch(/дальней/);
  });

  it('prices a contract without a market from the model', () => {
    const empty = { ...near, calls: near.calls.map(c => ({ ...c, bid: 0, ask: 0 })) };
    const plan = strategyPlan(byNo(3), catalog.strategies);
    const result = buildStrategy(plan, plan.variants[0], { ...base, near: { expiration: '18 DEC 26', chain: empty } });
    expect(result.legs[0]).toEqual(expect.objectContaining({ price: 1.23, priceSource: 'model' }));
    expect(netCost(result.legs)).toBeCloseTo(123);
  });
});

describe('strategy catalog: filters', () => {
  const plan = (no: number) => strategyPlan(byNo(no), catalog.strategies);

  it('filters by direction, volatility, greeks and text', () => {
    const sideways = catalog.strategies.filter(s => matchesFilter(s, plan(s.no), { ...EMPTY_FILTER, direction: ['sideways'] })).map(s => s.no);
    expect(sideways).toContain(7);
    expect(sideways).not.toContain(3);
    const longVega = catalog.strategies.filter(s => matchesFilter(s, plan(s.no), { ...EMPTY_FILTER, greeks: { vega: '+' } })).map(s => s.no);
    expect(longVega).toContain(8);
    expect(longVega).not.toContain(7);
    expect(matchesFilter(byNo(15), plan(15), { ...EMPTY_FILTER, query: 'butterfly' })).toBe(true);
    expect(matchesFilter(byNo(15), plan(15), { ...EMPTY_FILTER, volatility: ['Покупка'] })).toBe(false);
    expect(matchesFilter(byNo(39), plan(39), { ...EMPTY_FILTER, buildableOnly: true })).toBe(false);
  });
});

describe('strategy catalog: payoff preview', () => {
  const now = new Date(2026, 10, 27, 10, 0);

  it('draws the expiration P/L with its break-even', () => {
    const legs = [{ type: OptionType.CALL, side: 'BUY' as const, quantity: 1, strike: 100, expiration: '18 DEC 26', price: 2, priceSource: 'ask' as const }];
    const curves = previewCurves(legs, 100, () => 1, now);
    expect(curves.horizon).toBe(21);
    expect(curves.expiry[0]).toBeCloseTo(-200);
    expect(curves.breakEvens.length).toBe(1);
    expect(curves.breakEvens[0]).toBeCloseTo(102, 1);
    expect(curves.today[0]).toBeCloseTo(-100);
  });

  it('gives a butterfly a tent and a calendar its tent too', () => {
    const fly = strategyPlan(byNo(15), catalog.strategies);
    const shape = modelShape(fly, fly.variants[0], now)!;
    const mid = Math.floor(shape.length / 2);
    expect(Math.max(...shape)).toBeCloseTo(shape.slice(mid - 3, mid + 4).reduce((a, b) => Math.max(a, b), -Infinity));
    expect(shape[0]).toBeLessThan(0);
    const cal = strategyPlan(byNo(13), catalog.strategies);
    const tent = modelShape(cal, cal.variants[0], now)!;
    expect(tent[Math.floor(tent.length / 2)]).toBeGreaterThan(tent[0]);
    expect(tent[Math.floor(tent.length / 2)]).toBeGreaterThan(tent[tent.length - 1]);
    expect(modelShape(strategyPlan(byNo(39), catalog.strategies), { label: '', legs: null }, now)).toBeNull();
  });
});

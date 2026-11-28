import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PriceWindow, ZoomLimits, zoomLimits, zoomWindow } from './chartZoom';

/**
 * Regression coverage for the audit finding on where the shared chart gets its
 * zoom bounds.
 *
 * `chartZoomF3` moved the chart's scale reference off the window being resized
 * and onto the unzoomed scenario, and it passes. What it left standing was
 * `zoomLimits(unzoomedDomain ?? zoomDomain, currentSpot)` — a fallback to the
 * mutable window for "a caller that passes no unzoomed domain". That is the bug
 * with a default argument: `ScenarioExplorer`, the chart's other caller, passed
 * no unzoomed domain at all, so every chart in the analytics tools still measured
 * its clicks against whatever the user had already zoomed into, and forty clicks
 * out still widened the window past a hundred times the scenario there. A bound
 * that reads the thing it is bounding is not a bound, and neither is one that is
 * only in force when the caller remembers to ask for it.
 *
 * So the fallback is gone. The limits are `zoomLimits(unzoomedDomain, currentSpot)`
 * for every caller: the price when the workspace has one, the unzoomed window the
 * caller hands in when it has none, and `chartZoom`'s unit scale when it has
 * neither — a fixed ruler no click can stretch, which is a duller answer than the
 * scenario's own width but a stable one. Both callers now hand in a window that
 * no zoom touches, and that is pinned here as much as the arithmetic is, because
 * the finding is about who supplies the input as much as what is done with it.
 *
 * The arithmetic is `domain/chartZoom`, tested as the pure function it is. The
 * wiring is component code this project's node-environment vitest cannot mount,
 * so — as in `chartZoomF3` — that half is pinned by reading the sources.
 */
const here = dirname(fileURLToPath(import.meta.url));
const CHART_PATH = resolve(here, '..', 'components', 'RiskChart.tsx');
const APP_PATH = resolve(here, '..', 'App.tsx');
const EXPLORER_PATH = resolve(here, '..', 'components', 'analytics', 'ScenarioExplorer.tsx');

/** Drop leading `//` prose lines so assertions read the code, not the comments. */
const strip = (source: string): string =>
  source.split('\n').map(line => (/^\s*\/\//.test(line) ? '' : line)).join('\n');

const chart = () => strip(readFileSync(CHART_PATH, 'utf8'));
const app = () => strip(readFileSync(APP_PATH, 'utf8'));
const explorer = () => strip(readFileSync(EXPLORER_PATH, 'utf8'));

const read = (source: string, needle: string, label: string): number => {
  const index = source.indexOf(needle);
  if (index === -1) {
    throw new Error(`${label} no longer contains "${needle}". The zoom wiring moved; this test has to be re-read against it.`);
  }
  return index;
};

const sliceBetween = (source: string, start: string, end: string, label: string): string => {
  const from = read(source, start, label);
  const to = source.indexOf(end, from + start.length);
  if (to === -1) {
    throw new Error(`${label} no longer contains "${end}" after "${start}". The zoom wiring moved; this test has to be re-read against it.`);
  }
  return source.slice(from, to);
};

const chartLimits = () =>
  sliceBetween(chart(), 'const limits = useMemo(', '  );', 'components/RiskChart.tsx limits');
const appScenarioDomain = () =>
  sliceBetween(app(), 'const scenarioDomain = useMemo<[number, number]>(() => {', '}, [liveSpot, hasLiveSpot, priceSlices, activeLegs]);', 'App.tsx scenarioDomain');
const explorerUnzoomed = () =>
  sliceBetween(explorer(), 'const unzoomedDomain = useMemo', 'const domain: [number, number]', 'ScenarioExplorer.tsx unzoomedDomain');

/** Applies a run of clicks the way the chart's handler does, and returns the window. */
const clickRun = (start: PriceWindow, direction: 1 | -1, clicks: number, limits: ZoomLimits): PriceWindow => {
  let window = start;
  for (let i = 0; i < clicks; i++) {
    window = zoomWindow(window, direction, 0.15, limits) ?? window;
  }
  return window;
};
const width = (window: PriceWindow): number => window[1] - window[0];

/** The window a chart is showing, whatever supplied it. */
const BLANK: PriceWindow = [160, 240];

describe('F4: no caller can put the mutable window back into the bounds', () => {
  it('measures the zoom on the unzoomed window alone', () => {
    expect(chartLimits()).toContain('zoomLimits(unzoomedDomain, currentSpot)');
    expect(chart()).not.toMatch(/zoomLimits\([^)]*zoomDomain/);
    // The whole of the `?? zoomDomain` that served as a default: the window a
    // click is resizing, offered to the bounds meant to hold that resize still —
    // and it may not come back as a dependency either, since a memo that re-runs
    // per click would recompute the bounds even with the expression left alone.
    expect(chartLimits()).not.toContain('zoomDomain');
    expect(chartLimits()).toMatch(/\[\s*unzoomedDomain,\s*currentSpot\s*\]/);
  });

  it('still resizes the window on screen, so the prop has not been quietly dropped', () => {
    // The fix is about what the BOUNDS read, not about what the user sees: the
    // zoomed window stays the thing being widened and narrowed, and stays the
    // thing drawn.
    expect(chart()).toContain('zoomWindow(zoomDomain, direction, factor, limits)');
    expect(chart()).toContain('zoomDomain: [number, number];');
  });

  it('bounds a run of clicks just as hard when the caller supplies no window at all', () => {
    // The case the fallback existed for, now on the unit scale: the ruler is
    // neither a price nor a scenario, so it is the least interesting ruler
    // available — and the only one that provably cannot move.
    const limits = zoomLimits(undefined, null);
    expect(limits).toEqual({ minRange: 0.05, maxRange: 10 });

    const wide = clickRun(BLANK, 1, 80, limits);
    expect(width(wide)).toBeCloseTo(limits.maxRange, 8);
    const thin = clickRun(BLANK, -1, 80, limits);
    expect(width(thin)).toBeCloseTo(limits.minRange, 8);
    // A fixed ruler bounds from a window of any size, including one far outside
    // it, which is where a run of clicks that was never bounded ends up.
    expect(width(clickRun([-5000, 9000], 1, 40, limits))).toBeCloseTo(limits.maxRange, 8);
  });

  it('gives the same fallback for every input that names no width', () => {
    // Reversed, flat, incomplete or not a number: a window that cannot be
    // measured is treated as no window, never as a width of zero (which would
    // pin the chart where it stands) and never as the live one.
    for (const unzoomed of [undefined, null, [200, 200], [240, 160], [Number.NaN, 300], [Number.POSITIVE_INFINITY, 0]] as (PriceWindow | null | undefined)[]) {
      expect(zoomLimits(unzoomed, null)).toEqual({ minRange: 0.05, maxRange: 10 });
    }
    // A price that is not a price is no price either, and leaves the same fallback.
    for (const spot of [0, -50, Number.NaN, undefined] as (number | undefined)[]) {
      expect(zoomLimits(undefined, spot)).toEqual({ minRange: 0.05, maxRange: 10 });
    }
  });

  it('prefers an unusable window over no window when there is a price', () => {
    // Order of precedence, pinned: the price decides on its own and is never
    // overridden by a window, valid or otherwise.
    expect(zoomLimits([200, 200], 200)).toEqual({ minRange: 10, maxRange: 2000 });
    expect(zoomLimits(null, 200)).toEqual(zoomLimits([200, 200], 200));
    // And with a price, a window the caller hands in changes nothing at all.
    expect(zoomLimits([1000, 9000], 200)).toEqual({ minRange: 10, maxRange: 2000 });
  });

  it('bounds every step of a no-price run, and only that run', () => {
    // The property the finding is about, stated as a property: with a stable
    // input, the width after any number of clicks is inside the limits, both ends
    // stay finite, and the sequence stops moving once it has reached its bound.
    const limits = zoomLimits(BLANK, null);
    let window = BLANK;
    for (let i = 0; i < 120; i++) {
      window = zoomWindow(window, 1, 0.15, limits) ?? window;
      expect(width(window)).toBeLessThanOrEqual(limits.maxRange + 1e-9);
      expect(Number.isFinite(window[0]) && Number.isFinite(window[1])).toBe(true);
    }
    expect(width(window)).toBeCloseTo(limits.maxRange, 8);

    // The removed fallback, replayed step for step: the bounds recomputed from the
    // window each click, which is what `?? zoomDomain` handed the analytics tools.
    // The same 120 clicks are never refused and end up beyond anything the
    // scenario's own rule allows; the run inwards walks the floor toward zero.
    let fallback = BLANK;
    for (let i = 0; i < 120; i++) {
      fallback = zoomWindow(fallback, 1, 0.15, zoomLimits(fallback, null)) ?? fallback;
    }
    expect(width(fallback)).toBeGreaterThan(10_000 * limits.maxRange);

    let collapsed = BLANK;
    for (let i = 0; i < 120; i++) {
      collapsed = zoomWindow(collapsed, -1, 0.15, zoomLimits(collapsed, null)) ?? collapsed;
    }
    expect(width(collapsed)).toBeLessThan(limits.minRange / 10);
  });
});

describe('F4: both callers hand the chart a window that no zoom moves', () => {
  it('is given the workspace scenario, and never the window it is showing', () => {
    expect(app()).toContain('unzoomedDomain={scenarioDomain}');
    expect(app()).toContain('const chartDomain: [number, number] = zoomDomain ?? scenarioDomain;');
    // The scenario must be derived without looking at the user's zoom, or the
    // workspace hands the chart its own window back and the drift is back too.
    expect(appScenarioDomain()).not.toContain('zoomDomain');
  });

  it('gives the analytics tool the same treatment it gives the main chart', () => {
    const source = explorer();
    // This is the caller that had nothing to hand in and therefore got the
    // mutable window by default.
    expect(source).toContain('unzoomedDomain={unzoomedDomain}');
    expect(source).toContain('zoomDomain={domain}');
    expect(source).toContain('const domain: [number, number] = zoom || unzoomedDomain;');
  });

  it('memoises that window on the price alone, so zooming cannot resize its ruler', () => {
    const memo = explorerUnzoomed();
    expect(memo).toContain('[market.spot * 0.7, market.spot * 1.3]');
    // The dependency list, exactly: nothing that a zoom or a pan touches. A memo
    // that re-derived on the zoom state would be a second copy of `domain`, and
    // the chart would be back to measuring itself against its own output.
    expect(memo.slice(memo.lastIndexOf('], ['))).toContain('], [market.spot]);');
    expect(memo).not.toMatch(/\bzoom\b/);
  });

  it('still lets a reset return each chart to its own unzoomed scenario', () => {
    expect(explorer()).toContain('onResetZoom={() => setZoom(null)}');
    expect(app()).toContain('onResetZoom={() => setZoomDomain(null)}');
    // Which is what makes the unzoomed window the same thing the reset lands on:
    // one definition of "as wide as the scenario is", used for both.
    expect(explorer()).toContain('zoom || unzoomedDomain');
  });
});

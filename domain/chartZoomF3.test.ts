import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PriceWindow, ZoomLimits, zoomLimits, zoomWindow } from './chartZoom';

/**
 * Regression coverage for the audit finding on the chart's zoom bounds when the
 * workspace has no current price.
 *
 * The chart's zoom is measured against a scale reference, because "how wide may
 * this window get" is meaningless without one. With a current price the reference
 * is that price — and since no click moves the price, the limits held still while
 * the user zoomed, which is why the bug stayed invisible for so long. Without a
 * price (before the first quote commits) the reference was taken from the
 * window on screen: `currentSpot ?? range / 2`. So each click redefined the ruler
 * it was next measured against. Zoom out, the window widens, the ceiling rises,
 * and the next click is legal again: forty of them are never refused and leave the
 * domain at a couple of hundred times the scenario the user was looking at, where
 * the scenario's own rule settles it at five. Zoom in and the floor sinks with the
 * window, so the domain runs toward zero just as freely. Every single step passed
 * its own check; the drift only shows in the sequence, which is exactly why the
 * tests below drive runs of clicks rather than single ones.
 *
 * The fix is a second input — the domain the chart would paint with NO zoom
 * applied — and a rule: the reference is the price if there is one, otherwise that
 * stable scenario width, never the zoomed window. A proposed width is also clamped
 * into the limits now instead of being refused by them, so a window that ended up
 * outside them is pulled back on the next click instead of sitting there until the
 * user resets.
 *
 * One asymmetry is deliberate and pinned below: TICK DENSITY keeps following the
 * visible window. A ruler is meant to adapt to magnification — a chart zoomed to a
 * two-point slice wants ticks every 0.1, not every 5 — whereas scale limits that
 * adapt to magnification are the bug. `currentSpot ?? range / 2` used to serve
 * both, and inherited both roles.
 *
 * The arithmetic lives in `domain/chartZoom` and is tested here as the pure
 * function it is. Its wiring into `components/RiskChart` is component code this
 * project's node-environment vitest cannot mount, so — as in the neighbouring
 * `selectionIdentityWiring` suite — that half is pinned by
 * reading the source and asserting what the chart measures itself against.
 */
const here = dirname(fileURLToPath(import.meta.url));
const CHART_PATH = resolve(here, '..', 'components', 'RiskChart.tsx');
const APP_PATH = resolve(here, '..', 'App.tsx');

/** Drop leading `//` prose lines so assertions read the code, not the comments. */
const strip = (source: string): string =>
  source.split('\n').map(line => (/^\s*\/\//.test(line) ? '' : line)).join('\n');

const chart = () => strip(readFileSync(CHART_PATH, 'utf8'));
const app = () => strip(readFileSync(APP_PATH, 'utf8'));

const anchor = (source: string, needle: string, label: string, from = 0): number => {
  const index = source.indexOf(needle, from);
  if (index === -1) {
    throw new Error(`${label} no longer contains "${needle}". The zoom code moved; this test has to be re-read against it.`);
  }
  return index;
};

const sliceBetween = (source: string, start: string, end: string, label: string): string => {
  const from = anchor(source, start, label);
  return source.slice(from, anchor(source, end, label, from + start.length));
};

const chartZoomHandler = () =>
  sliceBetween(chart(), 'const handleZoom = useCallback(', '}, [zoomDomain, limits, onZoomDomainChange]);', 'components/RiskChart.tsx handleZoom');
const chartLimits = () =>
  sliceBetween(chart(), 'const limits = useMemo(', '[unzoomedDomain, currentSpot]', 'components/RiskChart.tsx limits');
const chartTicks = () =>
  sliceBetween(chart(), 'const xAxisTicks = useMemo(', '}, [zoomDomain, currentSpot]);', 'components/RiskChart.tsx xAxisTicks');
const appScenarioDomain = () =>
  sliceBetween(app(), 'const scenarioDomain = useMemo<[number, number]>(() => {', '}, [liveSpot, hasLiveSpot, priceSlices, activeLegs]);', 'App.tsx scenarioDomain');

/** Applies a run of clicks, each measured the way the handler measures it. */
const clickRun = (
  start: PriceWindow,
  direction: 1 | -1,
  clicks: number,
  limitsFor: (window: PriceWindow) => ZoomLimits,
): PriceWindow => {
  let window = start;
  for (let i = 0; i < clicks; i++) {
    window = zoomWindow(window, direction, 0.15, limitsFor(window)) ?? window;
  }
  return window;
};

/** The scenario the chart shows with no zoom and no price: strikes and slices. */
const SCENARIO: PriceWindow = [160, 240];

describe('F3: with no current price the zoom is measured against the scenario', () => {
  it('holds the limits still while the window they are applied to moves', () => {
    const atRest = zoomLimits(SCENARIO, null);
    // Whatever the user has already zoomed to, the ruler is the scenario's, so it
    // cannot be widened or narrowed by the act of zooming.
    for (const window of [[199.5, 200.5], [120, 280], [1000, 4000]] as PriceWindow[]) {
      expect(zoomLimits(SCENARIO, null)).toEqual(atRest);
      // And the window is not silently consulted instead: it gives a different
      // answer, which is precisely what must not be used.
      expect(zoomLimits(window, null)).not.toEqual(atRest);
    }
  });

  it('stops a run of zoom-out clicks at the scenario ceiling', () => {
    const limits = zoomLimits(SCENARIO, null);
    // The historical relation is kept: half the visible scenario stands in for a
    // price, so a 80-point window may reach 400 across and no further.
    expect(limits.maxRange).toBe(400);
    expect(limits.minRange).toBe(2);

    const settled = clickRun(SCENARIO, 1, 40, () => limits);
    expect(settled[1] - settled[0]).toBeCloseTo(limits.maxRange, 8);
  });

  it('would not stop that run at all while the limits followed the window', () => {
    // Characterises the bug rather than restating the fix: with the reference
    // re-read off each new window, forty wheel clicks are never refused, because
    // every one of them raises the ceiling it will next be judged by. The fixed
    // ceiling stops the same run at five times the scenario; this one is past
    // a hundred, and nothing on the way looked illegal.
    const drifted = clickRun(SCENARIO, 1, 40, window => zoomLimits(window, null));
    expect(drifted[1] - drifted[0]).toBeGreaterThan(1e4);
  });

  it('stops a run of zoom-in clicks at the scenario floor', () => {
    const limits = zoomLimits(SCENARIO, null);
    const settled = clickRun(SCENARIO, -1, 40, () => limits);
    expect(settled[1] - settled[0]).toBeCloseTo(limits.minRange, 8);

    // The other direction ran away the same way: the floor sank with the window,
    // so the domain converged on zero instead of on a usable minimum — here to a
    // hundredth of the smallest width the scenario's own rule allows.
    const collapsed = clickRun(SCENARIO, -1, 40, window => zoomLimits(window, null));
    expect(collapsed[1] - collapsed[0]).toBeLessThan(limits.minRange / 10);
  });

  it('keeps the zoom centred where the user was looking', () => {
    const limits = zoomLimits(SCENARIO, null);
    const window: PriceWindow = [195, 205];
    const next = zoomWindow(window, 1, 0.4, limits)!;
    expect((next[0] + next[1]) / 2).toBe(200);
    // Widening is symmetric, so the centre of a zoomed-in view cannot slide.
    expect(next[1] - 200).toBeCloseTo(205 - 200 + (0.4 * 10) / 2, 8);
  });
});

describe('F3: a current price still decides the zoom on its own', () => {
  it('uses the historical 5% floor and 10x ceiling around the price', () => {
    expect(zoomLimits(SCENARIO, 100)).toEqual({ minRange: 5, maxRange: 1000 });
    const small = zoomLimits([0, 10_000], 7);
    expect(small.minRange).toBeCloseTo(0.35, 10);
    expect(small.maxRange).toBeCloseTo(70, 10);
  });

  it('never lets the scenario override the price', () => {
    // The scenario moves when a leg is added or the slices are edited; the zoom
    // bounds of a live-priced workspace must not move with it.
    expect(zoomLimits(null, 100)).toEqual(zoomLimits([1000, 9000], 100));
    expect(zoomLimits([1000, 9000], 100)).toEqual({ minRange: 5, maxRange: 1000 });
  });

  it('runs the same number of clicks to the same place as before the fix', () => {
    // Byte-for-byte compatibility for the half that was never broken: a long run
    // of wheel clicks out from a spot-centred window lands on the 10x ceiling of
    // the price, exactly where it landed before any of this changed; and the run
    // inwards lands on the 5% floor.
    const limits = zoomLimits([160, 240], 200);
    const settled = clickRun([160, 240], 1, 30, () => limits);
    expect(settled[1] - settled[0]).toBeCloseTo(limits.maxRange, 8);
    const shrunk = clickRun([160, 240], -1, 40, () => limits);
    expect(shrunk[1] - shrunk[0]).toBeCloseTo(limits.minRange, 8);
  });

  it('treats a zero or unusable price as no price at all', () => {
    // A spot of 0 used to make both bounds 0, which pinned the window wherever it
    // already was. The scenario stands in instead, so the chart stays zoomable.
    expect(zoomLimits([160, 240], 0)).toEqual(zoomLimits([160, 240], null));
    expect(zoomLimits([160, 240], Number.NaN)).toEqual(zoomLimits([160, 240], null));
    expect(zoomLimits([160, 240], -50).minRange).toBe(2);
  });
});

describe('F3: out-of-bounds windows are pulled back rather than stranded', () => {
  const limits: ZoomLimits = { minRange: 2, maxRange: 400 };

  it('brings a window wider than the ceiling back to it on the next click', () => {
    const outside: PriceWindow = [-1000, 3000];
    const out = zoomWindow(outside, 1, 0.4, limits)!;
    expect(out[1] - out[0]).toBeCloseTo(limits.maxRange, 8);
    // Either direction heals it: a refusal would leave the user no way back but a
    // reset, because both clicks would keep proposing something still outside.
    const inwards = zoomWindow(outside, -1, 0.4, limits)!;
    expect(inwards[1] - inwards[0]).toBeCloseTo(limits.maxRange, 8);
  });

  it('brings a window narrower than the floor back up to it', () => {
    const outside: PriceWindow = [199.999, 200.001];
    const next = zoomWindow(outside, 1, 0.4, limits)!;
    expect(next[1] - next[0]).toBeCloseTo(limits.minRange, 8);
  });

  it('writes nothing when the click is already against its bound', () => {
    // Re-writing an identical domain would churn every value derived from it —
    // the sample points, the tooltip geometry, the slice markers — for no change.
    expect(zoomWindow([0, 400], 1, 0.4, limits)).toBeNull();
    expect(zoomWindow([199, 201], -1, 0.4, limits)).toBeNull();
  });

  it('refuses to move on inputs that describe no window or no limits', () => {
    expect(zoomWindow(null, 1, 0.4, limits)).toBeNull();
    expect(zoomWindow([200, 200], 1, 0.4, limits)).toBeNull();
    expect(zoomWindow([200, 100], 1, 0.4, limits)).toBeNull();
    expect(zoomWindow([Number.NaN, 300], 1, 0.4, limits)).toBeNull();
    expect(zoomWindow([190, 210], 1, Number.NaN, limits)).toBeNull();
    expect(zoomWindow([190, 210], 1, 0.4, { minRange: 0, maxRange: 400 })).toBeNull();
    expect(zoomWindow([190, 210], 1, 0.4, { minRange: 400, maxRange: 2 })).toBeNull();
  });

  it('keeps the step fractions the buttons and the wheel ask for', () => {
    const roomy: ZoomLimits = { minRange: 1e-9, maxRange: 1e9 };
    const width = (window: PriceWindow | null) => (window ? window[1] - window[0] : 0);
    // Same arithmetic as before the fix: the width is scaled by 1 +/- factor.
    expect(width(zoomWindow([190, 210], 1, 0.4, roomy))).toBeCloseTo(28, 8);
    expect(width(zoomWindow([190, 210], -1, 0.4, roomy))).toBeCloseTo(12, 8);
    expect(width(zoomWindow([190, 210], 1, 0.25, roomy))).toBeCloseTo(25, 8);
    expect(width(zoomWindow([190, 210], -1, 0.15, roomy))).toBeCloseTo(17, 8);
  });
});

describe('F3: the chart measures itself against the scenario it is given', () => {
  it('takes the unzoomed window as a prop and bounds every step with it', () => {
    expect(chart()).toContain('unzoomedDomain?: [number, number] | null;');
    expect(chartLimits()).toContain('zoomLimits(unzoomedDomain, currentSpot)');
    expect(chartZoomHandler()).toContain('zoomWindow(zoomDomain, direction, factor, limits)');
  });

  it('never measures a zoom against the window that zoom is resizing', () => {
    // The drift this replaces: `zoomLimits(unzoomedDomain ?? zoomDomain, ...)`,
    // where a caller that forgot the prop - or a user mid-zoom - handed the live
    // window to the very bounds meant to hold it still. `chartZoom`'s unit scale
    // is the fallback now, so the limits cannot see the window at all.
    expect(chartLimits()).not.toContain('zoomDomain');
    expect(chart()).not.toMatch(/zoomLimits\([^)]*\bzoomDomain\b/);
  });

  it('computes no scale of its own inside the zoom any more', () => {
    // The stand-in that caused the finding lived here, re-derived per click from
    // the window being resized. If it comes back, the drift comes back with it.
    expect(chartZoomHandler()).not.toMatch(/currentSpot\s*\?\?/);
    expect(chartZoomHandler()).not.toMatch(/scaleRef|range\s*\/\s*2/);
  });

  it('leaves the tick ruler following the visible window', () => {
    // Deliberate: density must adapt to magnification, or a zoomed-in chart loses
    // its axis labels. Pinning this here because both roles used to share one
    // expression, so "fix the bounds" could easily have been applied to it too.
    expect(chartTicks()).toMatch(/currentSpot\s*\?\?\s*Math\.max\(\(max - min\) \/ 2, 1\)/);
    expect(chartTicks()).not.toContain('unzoomedDomain');
  });

  it('is fed the workspace scenario, and can never be fed the zoomed window by mistake', () => {
    expect(app()).toContain('unzoomedDomain={scenarioDomain}');
    expect(app()).toContain('const chartDomain: [number, number] = zoomDomain ?? scenarioDomain;');
    // The scenario must be the UNZOOMED branch: a memo that short-circuited on the
    // user's zoom would hand the chart its own window back and restore the drift.
    expect(appScenarioDomain()).not.toContain('zoomDomain');
  });

  it('keeps reset returning to that scenario rather than to a remembered window', () => {
    expect(chart()).toContain('onClick={onResetZoom}');
    expect(app()).toContain('onResetZoom={() => setZoomDomain(null)}');
  });

  it('keeps pan as pan: a shift of the window, bounded by nothing but the reset', () => {
    // Panning moves the window without resizing it, so it never needed a scale —
    // and pinning that here documents why the fix touches zoom but not drag.
    expect(chart()).toContain('const shift = -(deltaX / width) * domainWidth;');
  });
});

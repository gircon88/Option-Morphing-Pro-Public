/**
 * The P&L chart's zoom arithmetic.
 *
 * A zoom is measured against a scale reference: the current price when the
 * workspace has one, and — when it has none — the width of the scenario the chart
 * would show UNZOOMED. Taking that reference from the window currently on screen
 * is what made the price-less chart drift: zooming out widens the window, a wider
 * window is a bigger reference, and a bigger reference raises the ceiling the next
 * click is measured against. The ceiling is then never reached, because every
 * click raises it again, and the matching click inwards lets the floor sink toward
 * zero — a run of clicks in either direction walks the domain off, each individual
 * step passing its own check on the way.
 *
 * So the reference comes from the unzoomed domain the caller hands in — the window
 * the chart would paint with no zoom applied, stable while the position and the
 * price are unchanged — and never from the zoomed one. A proposed width is then
 * CLAMPED into the limits instead of being refused by them: a window that is
 * already outside them (a scenario that changed size around it, a domain carried
 * over from elsewhere) is pulled back inside on the next click rather than left
 * outside, where a refusal would strand it until the user reset.
 *
 * With a current price the reference is that price, and it does not move when the
 * user zooms, so the limits were already stable there: this keeps that behaviour
 * step for step and fixes the half that had no price to stand on.
 *
 * Tick density deliberately is NOT here. A ruler is meant to adapt to
 * magnification — a chart zoomed to a two-point slice wants ticks every 0.1, not
 * every 5 — so `xAxisTicks` in the chart keeps deriving its step from the visible
 * window. Scale and ruler look alike in the arithmetic and have to move apart.
 */

/** A price window on the chart's x-axis. */
export type PriceWindow = [number, number];

/** The range bounds a zoom may propose, in price units. */
export interface ZoomLimits {
  readonly minRange: number;
  readonly maxRange: number;
}

/** A zoom step: -1 zooms in (narrows the window), +1 zooms out (widens it). */
export type ZoomDirection = 1 | -1;

/** A usable, positive current price — the scale reference when there is one. */
const usableSpot = (spot: number | null | undefined): number | null =>
  spot !== null && spot !== undefined && Number.isFinite(spot) && spot > 0 ? spot : null;

/** The width of a well-formed price window, or null when it names no width. */
const windowWidth = (window: PriceWindow | null | undefined): number | null => {
  if (!window) return null;
  const [min, max] = window;
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return max - min > 0 ? max - min : null;
};

/**
 * The limits a zoom is measured against.
 *
 * `unzoomed` is the domain the chart shows with no zoom applied, so with no
 * current price the ruler it provides stays the same size however far the user
 * has already zoomed. A caller with nothing stable to offer (no price, no
 * unzoomed window) falls back to a unit scale rather than to the live window.
 */
export function zoomLimits(
  unzoomed: PriceWindow | null | undefined,
  currentSpot: number | null | undefined,
): ZoomLimits {
  const spot = usableSpot(currentSpot);
  const base = windowWidth(unzoomed);
  // The visible scenario stands in for a price only when there is no price; the
  // price itself is never overridden by a window the user has zoomed.
  const scaleRef = spot ?? Math.max((base ?? 0) / 2, 1);
  const minRange = scaleRef * 0.05;
  return { minRange, maxRange: Math.max(scaleRef * 10, minRange) };
}

/**
 * The window a zoom step proposes, or null when the step must not move the chart.
 *
 * The mid-point is the user's: zooming narrows or widens around what they are
 * looking at, it never re-centres them. The proposed width is clamped into
 * `limits`, so a window outside them is brought back rather than driven further
 * out. A step that lands exactly where the window already is — the bound has been
 * reached — writes nothing at all: the chart is already where that click takes it,
 * and re-writing the same domain would churn every value derived from it.
 */
export function zoomWindow(
  current: PriceWindow | null | undefined,
  direction: ZoomDirection,
  factor: number,
  limits: ZoomLimits,
): PriceWindow | null {
  if (!current) return null;
  const [min, max] = current;
  const range = max - min;
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(range > 0)) return null;
  if (!Number.isFinite(factor) || !Number.isFinite(direction)) return null;

  const { minRange, maxRange } = limits;
  if (!(minRange > 0) || !Number.isFinite(maxRange) || maxRange < minRange) return null;

  const proposed = range * (1 + factor * direction);
  const clamped = Math.min(Math.max(proposed, minRange), maxRange);
  if (!Number.isFinite(clamped) || clamped <= 0) return null;
  // Already at the bound this click presses against: nothing to write.
  if (Math.abs(clamped - range) <= range * 1e-9) return null;

  const mid = (min + max) / 2;
  return [mid - clamped / 2, mid + clamped / 2];
}

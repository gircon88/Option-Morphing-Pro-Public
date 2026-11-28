/**
 * Placement of the vertical (90°-rotated) price labels on the risk chart.
 *
 * Pure geometry in screen pixels, no React and no recharts, so it can be tested
 * on its own. The chart hands in the plot rectangle, one request per vertical
 * line and a function that says which vertical pixel ranges the P&L curves
 * cover in a given column; this module decides where each label goes.
 *
 * Rule: a label sits at the TOP of the plot by default. If a curve passes
 * through the space it would take there, it moves to the BOTTOM; when both
 * touch a curve, the end that covers less of it wins. A label that would then
 * run into one already drawn is HIDDEN, never pushed further along the line:
 * lines that close together are told apart by the table, not by the chart.
 * Requests are served in order, so the first ones (the current price) win.
 */

export type Span = [number, number];

export interface LabelRequest {
  id: string;
  /** Pixel x of the vertical line. */
  x: number;
  /** Text length along the line, in pixels. */
  length: number;
  /** Which side of the line the text prefers. */
  side: 'left' | 'right';
}

export interface PlotRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface LabelPlacement {
  id: string;
  /** Column the text occupies (across the line). */
  x0: number;
  x1: number;
  /** Span the text occupies (along the line). y0 < y1. */
  y0: number;
  y1: number;
  anchor: 'top' | 'bottom';
  tier: number;
  /** Pixels of curve the label still covers (0 = clear). */
  curveOverlap: number;
}

export interface PlacementOptions {
  plot: PlotRect;
  /** Size of the rotated text across the line (≈ font size). */
  thickness: number;
  /** Gap between the line and the text. */
  gap?: number;
  /** Gap between the text and the top/bottom edge of the plot. */
  edgePad?: number;
  /** Gap between stacked labels. */
  stackGap?: number;
  /** Minimum free space kept between the columns of two labels side by side. */
  sideGap?: number;
  /** Extra room kept between a label and a curve. */
  clearance?: number;
  /** Vertical pixel ranges the curves cover between x0 and x1. */
  curveSpans: (x0: number, x1: number) => Span[];
}

const overlapLength = (a: Span, b: Span) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));

const boxesIntersect = (a: LabelPlacement, b: Omit<LabelPlacement, 'id' | 'anchor' | 'tier' | 'curveOverlap'>) =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

export function placeVerticalLabels(requests: LabelRequest[], options: PlacementOptions): LabelPlacement[] {
  const {
    plot,
    thickness,
    gap = 5,
    edgePad = 6,
    stackGap = 10,
    sideGap = 4,
    clearance = 3,
    curveSpans
  } = options;
  const placed: LabelPlacement[] = [];
  const height = plot.bottom - plot.top;

  for (const request of requests) {
    if (!Number.isFinite(request.x) || request.x < plot.left || request.x > plot.right) continue;
    if (!(request.length > 0) || request.length + edgePad * 2 > height) continue;

    // Column: preferred side, flipped when it would leave the plot.
    let x0 = request.side === 'right' ? request.x + gap : request.x - gap - thickness;
    if (x0 < plot.left) x0 = request.x + gap;
    if (x0 + thickness > plot.right) x0 = request.x - gap - thickness;
    const x1 = x0 + thickness;

    const spans = curveSpans(x0, x1);

    let best: LabelPlacement | null = null;
    for (const anchor of ['top', 'bottom'] as const) {
      const y0 = anchor === 'top' ? plot.top + edgePad : plot.bottom - edgePad - request.length;
      const y1 = y0 + request.length;
      const guarded: Span = [y0 - clearance, y1 + clearance];
      const curveOverlap = spans.reduce((sum, span) => sum + overlapLength(guarded, span), 0);
      const candidate: LabelPlacement = { id: request.id, x0, x1, y0, y1, anchor, tier: 0, curveOverlap };
      if (!best || curveOverlap < best.curveOverlap) best = candidate;
      if (curveOverlap === 0) break;
    }
    if (best) {
      const padded = { x0: best.x0 - sideGap, x1: best.x1 + sideGap, y0: best.y0 - stackGap / 2, y1: best.y1 + stackGap / 2 };
      if (placed.some(other => boxesIntersect(other, padded))) best = null;
    }
    if (best) placed.push(best);
  }
  return placed;
}

/**
 * Vertical pixel ranges a set of polylines covers between x0 and x1.
 * `xs` are the pixel x positions of the samples (ascending); each series gives
 * the pixel y of every sample, or null where it has no value.
 */
export function polylineSpans(xs: number[], series: Array<Array<number | null>>, x0: number, x1: number): Span[] {
  const spans: Span[] = [];
  const lo = Math.min(x0, x1);
  const hi = Math.max(x0, x1);
  for (const ys of series) {
    let min = Infinity;
    let max = -Infinity;
    const take = (y: number) => { if (y < min) min = y; if (y > max) max = y; };
    for (let i = 0; i < xs.length; i++) {
      const y = ys[i];
      if (y == null || !Number.isFinite(y)) continue;
      if (xs[i] >= lo && xs[i] <= hi) take(y);
      // Segment crossing into / out of the column: interpolate at its edges.
      const nx = xs[i + 1];
      const ny = ys[i + 1];
      if (nx === undefined || ny == null || !Number.isFinite(ny) || nx === xs[i]) continue;
      for (const edge of [lo, hi]) {
        if ((xs[i] - edge) * (nx - edge) < 0) take(y + ((ny - y) * (edge - xs[i])) / (nx - xs[i]));
      }
    }
    if (min <= max) spans.push([min, max]);
  }
  return spans;
}

/** Price labels show whole units only: 592.71 → "593". */
export const formatWholePrice = (price: number): string =>
  Number.isFinite(price) ? Math.round(price).toString() : '--';

/**
 * Zone probabilities printed above the plot. Each label stays horizontal while
 * it clears its neighbours; only the ones that would run into a neighbour are
 * rotated 90°; and a label that would still touch one already drawn, even
 * rotated, is hidden — at that density a percentage per zone tells nothing.
 */
export interface ZoneLabelRequest {
  id: string;
  /** Pixel x of the label's centre. */
  x: number;
  /** Text width in pixels. */
  width: number;
}

export interface ZoneLabelLayout {
  /** Orientation of every visible label. */
  orientation: Map<string, 'horizontal' | 'vertical'>;
  /** Ids drawn; the others are hidden. */
  visible: Set<string>;
  /** True when at least one visible label is rotated (the chart needs room on top). */
  anyVertical: boolean;
}

export function layoutZoneLabels(
  requests: ZoneLabelRequest[],
  { thickness, gap = 8, plotLeft = -Infinity, plotRight = Infinity }: { thickness: number; gap?: number; plotLeft?: number; plotRight?: number }
): ZoneLabelLayout {
  const inside = requests
    .filter(request => Number.isFinite(request.x) && request.x >= plotLeft && request.x <= plotRight)
    .sort((a, b) => a.x - b.x);
  const clears = (a: ZoneLabelRequest, b: ZoneLabelRequest | undefined) =>
    !b || Math.abs(b.x - a.x) >= (a.width + b.width) / 2 + gap;

  const orientation = new Map<string, 'horizontal' | 'vertical'>();
  const visible = new Set<string>();
  let lastRight = -Infinity;
  inside.forEach((request, i) => {
    const turn = !clears(request, inside[i - 1]) || !clears(request, inside[i + 1]);
    const half = turn ? thickness / 2 : request.width / 2;
    if (request.x - half < lastRight + gap / 2) return;
    orientation.set(request.id, turn ? 'vertical' : 'horizontal');
    visible.add(request.id);
    lastRight = request.x + half;
  });
  return { orientation, visible, anyVertical: [...orientation.values()].includes('vertical') };
}

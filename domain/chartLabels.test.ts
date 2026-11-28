import { describe, expect, it } from 'vitest';
import { formatWholePrice, layoutZoneLabels, placeVerticalLabels, polylineSpans } from './chartLabels';

const plot = { left: 70, top: 30, right: 870, bottom: 420 };
const none = () => [] as Array<[number, number]>;

describe('vertical price labels', () => {
  it('sit at the top when no curve passes there', () => {
    const [label] = placeVerticalLabels([{ id: 'a', x: 400, length: 40, side: 'left' }], { plot, thickness: 14, curveSpans: none });
    expect(label.anchor).toBe('top');
    expect(label.y0).toBe(plot.top + 6);
    expect(label.curveOverlap).toBe(0);
    expect(label.x1).toBeLessThanOrEqual(400);
  });

  it('move to the bottom when a curve crosses the top slot', () => {
    const [label] = placeVerticalLabels([{ id: 'a', x: 400, length: 40, side: 'left' }], {
      plot, thickness: 14, curveSpans: () => [[40, 60]]
    });
    expect(label.anchor).toBe('bottom');
    expect(label.y1).toBe(plot.bottom - 6);
    expect(label.curveOverlap).toBe(0);
  });

  it('take the end that covers the least curve when neither is clear', () => {
    const [label] = placeVerticalLabels([{ id: 'a', x: 400, length: 40, side: 'left' }], {
      plot, thickness: 14, curveSpans: () => [[30, 50], [380, 420]]
    });
    expect(label.anchor).toBe('top');
    expect(label.curveOverlap).toBeGreaterThan(0);
  });

  it('hide labels that would run into one already drawn instead of moving them', () => {
    const placed = placeVerticalLabels([
      { id: 'a', x: 400, length: 40, side: 'left' },
      { id: 'b', x: 405, length: 40, side: 'left' },
      { id: 'c', x: 460, length: 40, side: 'left' }
    ], { plot, thickness: 14, curveSpans: none });
    expect(placed.map(p => `${p.id}:${p.anchor}`)).toEqual(['a:top', 'c:top']);
  });

  it('keep a neighbour that a curve sent to the other end', () => {
    const placed = placeVerticalLabels([
      { id: 'a', x: 400, length: 40, side: 'left' },
      { id: 'b', x: 405, length: 40, side: 'left' }
    ], { plot, thickness: 14, curveSpans: (x0) => (x0 > 384 ? [[30, 80]] : []) });
    expect(placed.map(p => `${p.id}:${p.anchor}`)).toEqual(['a:top', 'b:bottom']);
  });

  it('flip to the other side of the line at the plot edge', () => {
    const [label] = placeVerticalLabels([{ id: 'a', x: plot.left + 2, length: 40, side: 'left' }], { plot, thickness: 14, curveSpans: none });
    expect(label.x0).toBeGreaterThan(plot.left);
  });

  it('skip lines outside the visible window', () => {
    expect(placeVerticalLabels([{ id: 'a', x: 10, length: 40, side: 'left' }], { plot, thickness: 14, curveSpans: none })).toEqual([]);
  });
});

describe('polylineSpans', () => {
  it('covers samples inside the column and interpolates at its edges', () => {
    const xs = [0, 100, 200];
    expect(polylineSpans(xs, [[0, 100, 0]], 40, 60)).toEqual([[40, 60]]);
    expect(polylineSpans(xs, [[10, 10, 10]], 90, 110)).toEqual([[10, 10]]);
  });

  it('ignores gaps in a series', () => {
    expect(polylineSpans([0, 100], [[null, null]], 0, 100)).toEqual([]);
  });
});

describe('formatWholePrice', () => {
  it('keeps the whole part only', () => {
    expect(formatWholePrice(592.71)).toBe('593');
    expect(formatWholePrice(480.2)).toBe('480');
    expect(formatWholePrice(Number.NaN)).toBe('--');
  });
});

describe('zone probability labels', () => {
  const req = (id: string, x: number) => ({ id, x, width: 48 });
  const rot = (layout: ReturnType<typeof layoutZoneLabels>) =>
    [...layout.visible].map(id => `${id}:${layout.orientation.get(id)![0]}`);

  it('stay horizontal while they fit side by side', () => {
    const layout = layoutZoneLabels([req('a', 100), req('b', 200), req('c', 300)], { thickness: 16 });
    expect(rot(layout)).toEqual(['a:h', 'b:h', 'c:h']);
    expect(layout.anyVertical).toBe(false);
  });

  it('rotate only the ones that would overlap a neighbour', () => {
    const layout = layoutZoneLabels([req('a', 100), req('b', 200), req('c', 230), req('d', 400)], { thickness: 16 });
    expect(rot(layout)).toEqual(['a:h', 'b:v', 'c:v', 'd:h']);
    expect(layout.anyVertical).toBe(true);
  });

  it('hide the ones that would still touch when rotated', () => {
    const layout = layoutZoneLabels([req('a', 100), req('b', 105), req('c', 130)], { thickness: 16 });
    expect(rot(layout)).toEqual(['a:v', 'c:v']);
  });

  it('drop labels outside the plot', () => {
    const layout = layoutZoneLabels([req('a', 10), req('b', 200)], { thickness: 16, plotLeft: 70, plotRight: 800 });
    expect([...layout.visible]).toEqual(['b']);
  });
});

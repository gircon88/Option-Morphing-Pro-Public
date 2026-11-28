/**
 * Break-even prices of a P/L curve: where it changes sign.
 *
 * A curve can be exactly zero over a whole range (a long option bought for 0
 * that expires today is worth nothing below its strike). Such a flat stretch is
 * not a field of break-evens: it yields one point — its middle — only when the
 * curve is negative on one side of it and positive on the other, and none when
 * it only touches zero. Points closer than `minGap` to each other or to an
 * `existing` price (the strikes) are merged.
 */
export function findBreakEvens(
  pnl: (price: number) => number,
  low: number,
  high: number,
  { samples = 400, existing = [] as number[], tolerance = 0.005 }: { samples?: number; existing?: number[]; tolerance?: number } = {}
): number[] {
  if (!(high > low) || samples < 1) return [];
  const sign = (value: number) => (Math.abs(value) <= tolerance || !Number.isFinite(value) ? 0 : value > 0 ? 1 : -1);
  const found: number[] = [];
  let lastNonZero: { price: number; value: number; sign: number } | null = null;
  let zeroRunStart: number | null = null;
  let previousPrice = low;
  for (let i = 0; i <= samples; i++) {
    const price = low + ((high - low) * i) / samples;
    const value = pnl(price);
    const s = sign(value);
    if (s === 0) {
      if (zeroRunStart === null) zeroRunStart = price;
    } else {
      if (lastNonZero && lastNonZero.sign !== s) {
        if (zeroRunStart === null) {
          // Adjacent samples on both sides of zero: interpolate the crossing.
          found.push(lastNonZero.price - lastNonZero.value * (price - lastNonZero.price) / (value - lastNonZero.value));
        } else {
          // A flat zero stretch between a loss and a profit: its middle.
          found.push((zeroRunStart + previousPrice) / 2);
        }
      }
      lastNonZero = { price, value, sign: s };
      zeroRunStart = null;
    }
    previousPrice = price;
  }
  const minGap = (high - low) / samples * 1.5;
  const result: number[] = [];
  for (const price of found.sort((a, b) => a - b)) {
    if (existing.some(p => Math.abs(p - price) < minGap) || result.some(p => Math.abs(p - price) < minGap)) continue;
    result.push(price);
  }
  return result;
}

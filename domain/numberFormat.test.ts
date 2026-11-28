import { describe, expect, it } from 'vitest';
import { formatInputValue, formatNumber, normalizeDecimalText, parseDecimal } from './numberFormat';

describe('numbers on screen', () => {
  it('always use a dot for decimals and a space between thousands', () => {
    expect(formatNumber(1234567.891)).toBe('1 234 567.89');
    expect(formatNumber(-12.5, 2)).toBe('-12.50');
    expect(formatNumber(1500, 0)).toBe('1 500');
    expect(formatNumber(1500.25, 2, { group: false })).toBe('1500.25');
    expect(formatNumber(Number.NaN)).toBe('—');
  });

  it('show input values with a dot and without trailing zeros', () => {
    expect(formatInputValue(12.5, 2)).toBe('12.5');
    expect(formatInputValue(637.123456, 2)).toBe('637.12');
    expect(formatInputValue(1000000, 2)).toBe('1000000');
    expect(formatInputValue(null)).toBe('');
  });
});

describe('typed numbers', () => {
  it('accept a comma or a dot as the decimal separator', () => {
    expect(parseDecimal('12,5')).toBe(12.5);
    expect(parseDecimal('12.5')).toBe(12.5);
    expect(parseDecimal(' -3 ')).toBe(-3);
    expect(parseDecimal('1 234,5')).toBe(1234.5);
    expect(parseDecimal(',5')).toBe(0.5);
    expect(parseDecimal('7,')).toBe(7);
    expect(normalizeDecimalText('12,5')).toBe('12.5');
  });

  it('refuse what is not a number yet', () => {
    for (const text of ['', '-', '.', ',', '1.2.3', '1,2,3', 'abc', '1e5']) expect(parseDecimal(text)).toBeNull();
  });

  it('refuse a decimal part where a whole number is expected', () => {
    expect(parseDecimal('3', { integer: true })).toBe(3);
    expect(parseDecimal('3,5', { integer: true })).toBeNull();
  });
});

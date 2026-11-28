/**
 * Numbers on screen: always a dot for decimals, a space between thousands —
 * whatever the language of the operating system. (`toLocaleString()` without a
 * locale follows the system, so a Spanish or Russian system turned 12.50 into
 * "12,50" in some places and "12.50" in others.)
 *
 * Typed numbers accept a comma as the decimal separator too: "12,5" → 12.5.
 */

/** 1234567.891 → "1 234 567.89" (decimals fixed, dot, space-grouped thousands). */
export function formatNumber(value: number, decimals = 2, { group = true }: { group?: boolean } = {}): string {
  if (!Number.isFinite(value)) return '—';
  const text = value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: group
  });
  return group ? text.replace(/,/g, ' ') : text;
}

/** The text a user typed, with a comma read as a decimal point and spaces dropped. */
export function normalizeDecimalText(text: string): string {
  return String(text ?? '').replace(/\s+/g, '').replace(/,/g, '.');
}

/**
 * Parses typed text into a number: "12,5", "12.5", " -3 ", "1 234,5" → numbers;
 * "", "-", ".", "1.2.3", "abc" → null. With `integer`, a decimal part is refused.
 */
export function parseDecimal(text: string, { integer = false }: { integer?: boolean } = {}): number | null {
  const normalized = normalizeDecimalText(text);
  const pattern = integer ? /^-?\d+$/ : /^-?(\d+\.?\d*|\.\d+)$/;
  if (!pattern.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/** A value shown in an input when it is not being edited: dot decimals, trailing zeros trimmed. */
export function formatInputValue(value: number | null | undefined, decimals?: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  const rounded = decimals === undefined ? value : Number(value.toFixed(decimals));
  // Number#toString never uses a comma and never groups thousands.
  return String(rounded);
}

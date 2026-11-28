import React, { useState } from 'react';
import { formatInputValue, normalizeDecimalText, parseDecimal } from '../domain/numberFormat';

type NativeProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'min' | 'max' | 'step'>;

interface NumberInputProps extends NativeProps {
  value: number | null | undefined;
  /** Called with every valid number typed (comma or dot), clamped to min/max. */
  onValueChange: (value: number) => void;
  /** Called when the field is cleared, if clearing means something. */
  onClear?: () => void;
  /** Decimals shown while the field is not being edited (trailing zeros trimmed). */
  decimals?: number;
  integer?: boolean;
  min?: number;
  max?: number;
}

/**
 * Number field for the whole app: shows a dot as the decimal separator,
 * accepts a comma too ("12,5" → 12.5, shown as "12.5" as it is typed), and
 * never depends on the language of the operating system. While the field has
 * focus the user's text is kept as typed (so "12." or "-" can be on the way to
 * a number); it is reformatted when the field loses focus.
 */
const NumberInput: React.FC<NumberInputProps> = ({ value, onValueChange, onClear, decimals, integer = false, min, max, onFocus, onBlur, ...rest }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? formatInputValue(value, integer ? 0 : decimals);
  return (
    <input
      {...rest}
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      autoComplete="off"
      spellCheck={false}
      value={shown}
      onFocus={event => { setDraft(formatInputValue(value, integer ? 0 : decimals)); onFocus?.(event); }}
      onBlur={event => { setDraft(null); onBlur?.(event); }}
      onChange={event => {
        const text = normalizeDecimalText(event.target.value);
        setDraft(text);
        if (text === '') { onClear?.(); return; }
        const parsed = parseDecimal(text, { integer });
        if (parsed === null) return;
        let next = parsed;
        if (min !== undefined && next < min) next = min;
        if (max !== undefined && next > max) next = max;
        onValueChange(next);
      }}
    />
  );
};

export default NumberInput;

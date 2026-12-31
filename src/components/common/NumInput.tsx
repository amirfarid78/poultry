import React, { useEffect, useRef, useState } from 'react';
import { normalizeNumericInput } from '../../utils/calculations';

/**
 * Numeric input without the stuck leading zero (client screenshot
 * 31 Dec 2026: purchase weight showed "01001"). Displays empty when
 * the value is 0 (placeholder shows instead), typing replaces the 0,
 * decimals like 0.5 can be typed, empty is allowed while typing.
 * The numeric value upstream is unchanged in meaning — only the
 * text handling differs from a raw <input type="number">.
 */
export interface NumInputProps {
  value: number;
  onValueChange: (n: number) => void;
  className?: string;
  placeholder?: string;
  integer?: boolean;
  allowNegative?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  /** Keep the POS wheel-scroll guard: blur instead of changing value. */
  blurOnWheel?: boolean;
}

export const NumInput = React.forwardRef<HTMLInputElement, NumInputProps>(
  ({ value, onValueChange, className, placeholder, integer, allowNegative, required, autoFocus, blurOnWheel }, ref) => {
    const [text, setText] = useState<string>(value ? String(value) : '');
    const focusedRef = useRef(false);

    // Sync from upstream (presets, resets, party change) when not typing.
    useEffect(() => {
      if (focusedRef.current) return;
      setText(value ? String(value) : '');
    }, [value]);

    return (
      <input
        ref={ref}
        type="text"
        inputMode={integer ? 'numeric' : 'decimal'}
        dir="ltr"
        value={text}
        placeholder={placeholder}
        required={required}
        autoFocus={autoFocus}
        className={className}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onBlur={() => {
          focusedRef.current = false;
          setText(value ? String(value) : '');
        }}
        onWheel={blurOnWheel ? (e) => e.currentTarget.blur() : undefined}
        onChange={(e) => {
          const norm = normalizeNumericInput(e.target.value, {
            allowDecimal: !integer,
            allowNegative,
          });
          setText(norm);
          const n = parseFloat(norm);
          onValueChange(Number.isFinite(n) ? n : 0);
        }}
      />
    );
  }
);
NumInput.displayName = 'NumInput';

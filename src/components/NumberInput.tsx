import React, { useEffect, useRef, useState } from 'react';
import { clampNum, type NumLimit } from '../engine/projectSchema';

const COMMIT_DELAY_MS = 350;

/**
 * Numeric field that keeps what the user is typing as text and only commits complete, in-range values,
 * so clearing the box and typing "15" never passes through 1, 31 or 315.
 */
export const NumberInput: React.FC<{
  value: number;
  limits: NumLimit;
  step?: string;
  disabled?: boolean;
  'aria-label'?: string;
  onCommit: (v: number) => void;
}> = ({ value, limits, step, disabled, 'aria-label': label, onCommit }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const parsed = draft === null || draft.trim() === '' ? NaN : Number(draft);
  const outOfRange = draft !== null && (!Number.isFinite(parsed) || clampNum(parsed, limits) !== parsed);

  const finish = () => {
    window.clearTimeout(timer.current);
    if (draft === null) return;
    setDraft(null);
    if (Number.isFinite(parsed)) {
      const v = clampNum(parsed, limits);
      if (v !== value) commitRef.current(v);
    }
  };

  return (
    <input
      type="number"
      step={step}
      disabled={disabled}
      aria-label={label}
      min={limits.min}
      max={limits.max}
      title={`${limits.min} – ${limits.max}`}
      aria-invalid={outOfRange || undefined}
      value={draft ?? value}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        window.clearTimeout(timer.current);
        const n = next.trim() === '' ? NaN : Number(next);
        if (Number.isFinite(n) && clampNum(n, limits) === n) {
          timer.current = window.setTimeout(() => {
            if (n !== value) commitRef.current(n);
          }, COMMIT_DELAY_MS);
        }
      }}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish();
      }}
    />
  );
};

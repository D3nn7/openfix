import { useReducedMotion, useTicker } from './motion';

interface ProgressBarProps {
  value?: number;
  max?: number;
  width?: number;
  label?: string;
  showValue?: boolean;
}

export function ProgressBar({ value, max = 100, width = 20, label, showValue }: ProgressBarProps) {
  const reduced = useReducedMotion();
  const indeterminate = value === undefined;
  const tick = useTicker(90, indeterminate && !reduced);
  let filled: number;
  let offset = 0;
  if (indeterminate) {
    filled = Math.max(3, Math.round(width / 5));
    offset = reduced ? 0 : tick % (width - filled + 1);
  } else {
    filled = Math.round((Math.min(Math.max(value, 0), max) / max) * width);
  }
  const before = '░'.repeat(offset);
  const bar = '█'.repeat(filled);
  const after = '░'.repeat(Math.max(0, width - offset - filled));
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      {...(indeterminate ? {} : { 'aria-valuenow': value })}
    >
      <span className="bar" aria-hidden="true">
        [<span className="empty">{before}</span>
        {bar}
        <span className="empty">{after}</span>]
      </span>
      {showValue && !indeterminate ? <span className="dim"> {value}</span> : null}
    </span>
  );
}

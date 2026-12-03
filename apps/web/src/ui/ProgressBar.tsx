import { cn } from '@/lib/utils';
import { useReducedMotion, useTicker } from './motion';

interface ProgressBarProps {
  value?: number;
  max?: number;
  width?: number;
  label?: string;
  showValue?: boolean;
  className?: string;
}

export function ProgressBar({
  value,
  max = 100,
  width = 20,
  label,
  showValue,
  className,
}: ProgressBarProps) {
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
      className={cn('inline-flex items-center gap-2 font-mono text-xs whitespace-pre', className)}
      {...(indeterminate ? {} : { 'aria-valuenow': value })}
    >
      <span aria-hidden="true">
        <span className="text-muted-foreground/40">{before}</span>
        <span className="text-brand">{bar}</span>
        <span className="text-muted-foreground/40">{after}</span>
      </span>
      {showValue && !indeterminate ? <span className="text-muted-foreground">{value}</span> : null}
    </span>
  );
}

import { cn } from '@/lib/utils';

export function AsciiBar({
  value,
  max,
  width = 24,
  className,
  tone = 'text-brand',
}: {
  value: number;
  max: number;
  width?: number;
  className?: string;
  tone?: string;
}) {
  const filled = Math.round((value / Math.max(1, max)) * width);
  return (
    <span
      aria-hidden="true"
      className={cn('font-mono text-xs tracking-tighter whitespace-pre', className)}
    >
      <span className={tone}>{'█'.repeat(filled)}</span>
      <span className="text-muted-foreground/35">{'░'.repeat(width - filled)}</span>
    </span>
  );
}

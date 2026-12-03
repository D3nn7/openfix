import type { Severity } from '@openfix/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const SEVERITY: Record<Severity, { label: string; tone: string }> = {
  critical: { label: 'Critical', tone: 'border-destructive/25 bg-destructive/10 text-destructive' },
  high: { label: 'High', tone: 'border-high/25 bg-high/10 text-high' },
  medium: { label: 'Medium', tone: 'border-warning/25 bg-warning/10 text-warning' },
  low: { label: 'Low', tone: 'border-info/25 bg-info/10 text-info' },
  info: { label: 'Info', tone: 'border-border bg-muted text-muted-foreground' },
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  const meta = SEVERITY[severity];
  return (
    <Badge variant="outline" className={cn('min-w-[4.25rem] font-medium', meta.tone)}>
      {meta.label}
    </Badge>
  );
}

export type DotTone = 'ok' | 'warn' | 'error' | 'unconfigured' | 'idle' | 'busy';

const DOT: Record<DotTone, string> = {
  ok: 'bg-success',
  warn: 'bg-warning',
  error: 'bg-destructive',
  busy: 'animate-dot bg-brand',
  unconfigured: 'border border-muted-foreground/50',
  idle: 'border border-muted-foreground/50',
};

export function StatusDot({ tone, label }: { tone: DotTone; label?: string }) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      className={cn('inline-block size-2 shrink-0 rounded-full', DOT[tone])}
    />
  );
}

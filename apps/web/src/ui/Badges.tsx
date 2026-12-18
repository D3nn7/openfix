import { SEVERITIES, type Severity } from '@openfix/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const SEVERITY: Record<Severity, { label: string; tone: string }> = {
  critical: { label: 'Critical', tone: 'border-destructive/40 bg-destructive/15 text-destructive' },
  high: { label: 'High', tone: 'border-high/40 bg-high/15 text-high' },
  medium: { label: 'Medium', tone: 'border-warning/40 bg-warning/15 text-warning' },
  low: { label: 'Low', tone: 'border-info/40 bg-info/15 text-info' },
  info: { label: 'Info', tone: 'border-border bg-muted text-muted-foreground' },
};

export const severityText: Record<Severity, string> = {
  critical: 'text-destructive',
  high: 'text-high',
  medium: 'text-warning',
  low: 'text-info',
  info: 'text-muted-foreground',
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
      className={cn('inline-block size-2 shrink-0 rounded-[2px]', DOT[tone])}
    />
  );
}

export function SeverityCounts({ counts }: { counts: Partial<Record<Severity, number>> }) {
  const entries = [...SEVERITIES].reverse().filter((severity) => (counts[severity] ?? 0) > 0);
  if (entries.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Open findings by severity">
      {entries.map((severity) => (
        <li key={severity}>
          <Badge
            variant="outline"
            className={cn('font-medium tabular-nums', SEVERITY[severity].tone)}
          >
            {counts[severity]} {SEVERITY[severity].label}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

import type { Severity } from '@openfix/shared';

const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'CRIT',
  high: 'HIGH',
  medium: 'MED ',
  low: 'LOW ',
  info: 'INFO',
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={`sev sev-${severity}`} title={severity}>
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

export type DotTone = 'ok' | 'warn' | 'error' | 'unconfigured' | 'idle' | 'busy';

export function StatusDot({ tone, label }: { tone: DotTone; label?: string }) {
  const glyph = tone === 'unconfigured' || tone === 'idle' ? '○' : '●';
  return (
    <span className={`dot ${tone}`} role={label ? 'img' : undefined} aria-label={label}>
      {glyph}
    </span>
  );
}

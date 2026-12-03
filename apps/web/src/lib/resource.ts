import type { Finding, ResourceKind, Severity } from '@openfix/shared';
import type { DotTone } from '../ui';

export const RESOURCE_KIND_LABEL: Record<ResourceKind, string> = {
  application: 'Application',
  service: 'Service',
  database: 'Database',
};

export function statusTone(status: string): DotTone {
  const value = status.toLowerCase();
  if (value.startsWith('running') && !value.includes('unhealthy')) return 'ok';
  if (value.includes('degraded') || value.includes('restarting') || value.includes('starting'))
    return 'warn';
  if (value.includes('unhealthy') || value.startsWith('exited') || value.includes('error'))
    return 'error';
  return 'idle';
}

export function countBySeverity(findings: Finding[]): Partial<Record<Severity, number>> {
  const counts: Partial<Record<Severity, number>> = {};
  for (const finding of findings) counts[finding.severity] = (counts[finding.severity] ?? 0) + 1;
  return counts;
}

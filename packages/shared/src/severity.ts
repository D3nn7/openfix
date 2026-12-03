import { z } from 'zod';

export const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const;
export const severitySchema = z.enum(SEVERITIES);
export type Severity = z.infer<typeof severitySchema>;

const rank: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

export function severityRank(severity: Severity): number {
  return rank[severity];
}

export function compareSeverityDesc(a: Severity, b: Severity): number {
  return rank[b] - rank[a];
}

export function meetsSeverity(actual: Severity, minimum: Severity): boolean {
  return rank[actual] >= rank[minimum];
}

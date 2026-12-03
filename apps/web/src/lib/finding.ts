import type { FindingKind } from '@openfix/shared';

export const KIND_LABEL: Record<FindingKind, string> = {
  deployment_failed: 'Deployment',
  resource_unhealthy: 'Health',
  vulnerability: 'Vulnerability',
};

export function detailString(details: Record<string, unknown>, key: string): string | null {
  const value = details[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

export function detailNumber(details: Record<string, unknown>, key: string): number | null {
  const value = details[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function detailBool(details: Record<string, unknown>, key: string): boolean {
  return details[key] === true;
}

export function safeHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:' ? value : null;
  } catch {
    return null;
  }
}

export function formatEpss(value: number): string {
  const percent = value <= 1 ? value * 100 : value;
  return `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
}

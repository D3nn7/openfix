import type {
  BulkFindingAction,
  BulkFindingResult,
  Finding,
  FindingKind,
  FindingStatus,
} from '@openfix/shared';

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

export const STATUS_LABEL: Record<FindingStatus, string> = {
  open: 'Open',
  muted: 'Muted',
  ignored: 'Ignored',
  resolved: 'Resolved',
};

/** Open and muted findings can be ignored or (re)muted. */
export const canTriage = (finding: Finding): boolean =>
  finding.status === 'open' || finding.status === 'muted';

/** Ignored and muted findings can be brought back. */
export const canReopen = (finding: Finding): boolean =>
  finding.status === 'ignored' || finding.status === 'muted';

/** Resolved findings are history; everything else can be part of a selection. */
export const canSelect = (finding: Finding): boolean => finding.status !== 'resolved';

export function muteLabel(days: number): string {
  return days === 1 ? '1 day' : `${days} days`;
}

function plural(count: number): string {
  return `${count} ${count === 1 ? 'finding' : 'findings'}`;
}

/** One sentence for the toast after a bulk action. */
export function bulkMessage(request: BulkFindingAction, result: BulkFindingResult): string {
  if (result.updated === 0) return 'Nothing changed';
  const what = plural(result.updated);
  const base =
    request.action === 'ignore'
      ? `Ignored ${what}`
      : request.action === 'reopen'
        ? `Reopened ${what}`
        : `Muted ${what} for ${muteLabel(request.days)}`;
  return result.skipped > 0 ? `${base} (${result.skipped} skipped)` : base;
}

/** Findings of one application next to each other, in the order the applications first appear. */
export function groupByResource(findings: Finding[]): Map<string, Finding[]> {
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) {
    groups.set(finding.resourceId, [...(groups.get(finding.resourceId) ?? []), finding]);
  }
  return groups;
}

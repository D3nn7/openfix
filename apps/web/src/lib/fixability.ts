import type { Analysis, Finding, ImageCheck, ImageCheckStatus } from '@openfix/shared';
import type { DotTone } from '../ui';

/** The finding was judged not fixable by the pre-analysis or a fix run. */
export const isBlocked = (finding: Finding): boolean => finding.fixability.state === 'blocked';

/**
 * Short label for why a finding cannot be fixed now, or null when it can be tried. The detailed
 * reason of a blocked finding is shown on the finding itself.
 */
export function notFixableReason(finding: Finding): string | null {
  if (isBlocked(finding)) return 'Cannot be fixed now';
  if (finding.awaitingFix) return 'No upstream fix yet';
  return null;
}

export const FIXABILITY_SOURCE_LABEL = {
  upstream: 'reported by the source',
  analysis: 'found by the pre-analysis',
  run: 'found during a fix run',
} as const;

export const IMAGE_STATUS_LABEL: Record<ImageCheckStatus, string> = {
  hardened: 'Hardened',
  partial: 'Partly hardened',
  standard: 'Standard image',
  unknown: 'Unknown',
};

export const IMAGE_STATUS_TONE: Record<ImageCheckStatus, DotTone> = {
  hardened: 'ok',
  partial: 'warn',
  standard: 'error',
  unknown: 'idle',
};

/** Short sentence for the application list. */
export function imageSummary(check: ImageCheck): string {
  switch (check.status) {
    case 'hardened':
      return `Built from ${check.registry}`;
    case 'partial':
      return 'Final image is hardened, a build stage is not';
    case 'standard':
      return `Final image is not from ${check.registry}`;
    default:
      return check.note ?? 'Could not tell which base images are used';
  }
}

export const isAnalysisRunning = (analysis: Analysis | null): boolean =>
  analysis?.status === 'queued' || analysis?.status === 'running';

/** What the application list says about the pre-analysis of one application. */
export function analysisLabel(
  enabled: boolean,
  analysis: Analysis | null,
): { text: string; tone: DotTone } {
  if (!enabled) return { text: 'Off', tone: 'idle' };
  if (!analysis) return { text: 'Not run yet', tone: 'idle' };
  switch (analysis.status) {
    case 'queued':
      return { text: 'Queued', tone: 'busy' };
    case 'running':
      return { text: 'Analysing', tone: 'busy' };
    case 'failed':
      return { text: 'Failed', tone: 'error' };
    default: {
      if (analysis.blocked > 0)
        return {
          text: `${analysis.fixable} fixable · ${analysis.blocked} blocked`,
          tone: 'warn',
        };
      return {
        text: analysis.fixable > 0 ? `${analysis.fixable} fixable` : 'Nothing to fix',
        tone: 'ok',
      };
    }
  }
}

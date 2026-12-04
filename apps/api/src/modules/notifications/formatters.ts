import type { NotificationEvent, Severity } from '@openfix/shared';
import { compareSeverityDesc } from '@openfix/shared';
import type { AppriseType } from './apprise.client';

export interface FindingBrief {
  title: string;
  severity: Severity;
  resourceName: string;
}

export interface RunBrief {
  id: string;
  resourceName: string;
  repoFullName: string;
  summary?: string | null;
  prUrl?: string | null;
}

export type NotificationPayload =
  | { event: 'finding.new'; sourceName: string; findings: FindingBrief[]; total: number }
  | { event: 'finding.resolved'; sourceName: string; findings: FindingBrief[]; total: number }
  | { event: 'check.failed'; sourceName: string; error: string }
  | { event: 'fix.started'; run: RunBrief }
  | { event: 'fix.awaiting_approval'; run: RunBrief }
  | { event: 'fix.needs_input'; run: RunBrief; question: string }
  | { event: 'fix.pr_created'; run: RunBrief }
  | { event: 'fix.failed'; run: RunBrief; error: string }
  | { event: 'fix.limit_reached'; limit: number }
  | { event: 'skill.update_available'; skill: string; repo: string }
  | { event: 'skill.updated'; skill: string; repo: string };

export interface FormattedNotification {
  title: string;
  body: string;
  type: AppriseType;
}

const MAX_LISTED = 10;

const SEVERITY_MARK: Record<Severity, string> = {
  critical: '[critical]',
  high: '[high]',
  medium: '[medium]',
  low: '[low]',
  info: '[info]',
};

function listFindings(findings: FindingBrief[], total: number): string[] {
  const sorted = [...findings].sort((a, b) => compareSeverityDesc(a.severity, b.severity));
  const lines = sorted
    .slice(0, MAX_LISTED)
    .map(
      (finding) => `${SEVERITY_MARK[finding.severity]} ${finding.title} (${finding.resourceName})`,
    );
  if (total > lines.length) lines.push(`... and ${total - lines.length} more`);
  return lines;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export function formatNotification(
  payload: NotificationPayload,
  appUrl: string,
): FormattedNotification {
  const link = (path: string): string => `${appUrl.replace(/\/+$/, '')}${path}`;
  switch (payload.event) {
    case 'finding.new': {
      const severe = payload.findings.some(
        (finding) => finding.severity === 'critical' || finding.severity === 'high',
      );
      return {
        title: `OpenFix: ${plural(payload.total, 'new finding')} on ${payload.sourceName}`,
        body: [...listFindings(payload.findings, payload.total), '', link('/findings')].join('\n'),
        type: severe ? 'failure' : 'warning',
      };
    }
    case 'finding.resolved':
      return {
        title: `OpenFix: ${plural(payload.total, 'finding')} resolved on ${payload.sourceName}`,
        body: [...listFindings(payload.findings, payload.total), '', link('/findings')].join('\n'),
        type: 'success',
      };
    case 'check.failed':
      return {
        title: `OpenFix: check of ${payload.sourceName} failed`,
        body: `${payload.error}\n\n${link('/settings/sources')}`,
        type: 'failure',
      };
    case 'fix.started':
      return {
        title: `OpenFix: fix started for ${payload.run.resourceName}`,
        body: `Repository: ${payload.run.repoFullName}\n${link(`/runs/${payload.run.id}`)}`,
        type: 'info',
      };
    case 'fix.awaiting_approval':
      return {
        title: `OpenFix: fix for ${payload.run.resourceName} awaits approval`,
        body: [payload.run.summary ?? '', link(`/runs/${payload.run.id}`)]
          .filter(Boolean)
          .join('\n\n'),
        type: 'warning',
      };
    case 'fix.needs_input':
      return {
        title: `OpenFix: fix for ${payload.run.resourceName} needs your input`,
        body: `${payload.question}\n\n${link(`/runs/${payload.run.id}`)}`,
        type: 'warning',
      };
    case 'fix.pr_created':
      return {
        title: `OpenFix: pull request created for ${payload.run.resourceName}`,
        body: [payload.run.summary ?? '', payload.run.prUrl ?? '', link(`/runs/${payload.run.id}`)]
          .filter(Boolean)
          .join('\n\n'),
        type: 'success',
      };
    case 'fix.failed':
      return {
        title: `OpenFix: fix for ${payload.run.resourceName} failed`,
        body: `${payload.error}\n\n${link(`/runs/${payload.run.id}`)}`,
        type: 'failure',
      };
    case 'fix.limit_reached':
      return {
        title: 'OpenFix: daily auto-fix limit reached',
        body: `${plural(payload.limit, 'run')} per day. Remaining findings wait until tomorrow or can be started manually.\n\n${link('/findings')}`,
        type: 'warning',
      };
    case 'skill.update_available':
      return {
        title: `OpenFix: update available for skill ${payload.skill}`,
        body: `Source: ${payload.repo}\nReview the changes before they are used by the agents.\n\n${link('/settings/skills')}`,
        type: 'info',
      };
    case 'skill.updated':
      return {
        title: `OpenFix: skill ${payload.skill} updated`,
        body: `Source: ${payload.repo}\nApplied automatically.\n\n${link('/settings/skills')}`,
        type: 'info',
      };
  }
}

export function previewUrl(url: string): string {
  const match = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(url);
  if (!match) return '•••';
  const host = /@([^/@\s?#]+)(?:[/?#]|$)/.exec(match[2] ?? '')?.[1];
  return `${match[1]?.toLowerCase()}://•••${host ? `@${host}` : ''}`;
}

export const TEST_NOTIFICATION: FormattedNotification = {
  title: 'OpenFix test notification',
  body: 'If you can read this, the notification target works.',
  type: 'info',
};

export type { NotificationEvent };

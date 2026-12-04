import { isRunActive, type Run, type RunStatus } from '@openfix/shared';

export type RunFilter = 'all' | 'needs-you' | 'active' | 'finished';

const NEEDS_YOU_STATUSES: readonly RunStatus[] = ['waiting', 'awaiting_approval'];

/** A person has to act: answer the coordinator or approve the pull request. */
export const needsYou = (run: Pick<Run, 'status'>): boolean =>
  NEEDS_YOU_STATUSES.includes(run.status);

export function matchesFilter(run: Pick<Run, 'status'>, filter: RunFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'needs-you':
      return needsYou(run);
    case 'active':
      return isRunActive(run.status);
    case 'finished':
      return !isRunActive(run.status) && !needsYou(run);
  }
}

/** First meaningful line of a Markdown text, without list or heading markers. */
export function firstLine(text: string, max = 120): string {
  const line =
    text
      .split('\n')
      .map((entry) => entry.replace(/^\s*(#{1,6}|[-*]|\d+[.)])\s+/, '').trim())
      .find((entry) => entry !== '') ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** One line for a list: why the run failed or what it did. */
export function runResult(run: Pick<Run, 'status' | 'summary' | 'error'>): string | null {
  if (run.status === 'failed') return run.error ? firstLine(run.error) : null;
  return run.summary ? firstLine(run.summary) : null;
}

/** Why the operator cannot write to a run, or null while the chat is open. */
export function chatLockReason(run: Pick<Run, 'status' | 'sandbox'>): string | null {
  if (run.status === 'merged') return 'This pull request is merged. Start a new run to continue.';
  if (run.status === 'closed') return 'This pull request is closed. Start a new run to continue.';
  if (run.status === 'cancelled') return 'This run was cancelled.';
  if (!isRunActive(run.status) && run.sandbox.state !== 'active')
    return 'The sandbox was removed. Start a new run from the findings to continue.';
  return null;
}

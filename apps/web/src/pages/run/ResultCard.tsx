import type { Run, RunStatus } from '@openfix/shared';
import {
  CircleX,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  ShieldQuestion,
  type LucideIcon,
} from 'lucide-react';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useRunActions, useRunDiff } from '../../api/hooks';
import { Button, Markdown } from '../../ui';
import { Counts } from './DiffView';

interface Outcome {
  icon: LucideIcon;
  tone: string;
  title: (run: Run) => string;
  hint: string | null;
}

const pr = (run: Run): string => (run.prNumber ? `#${run.prNumber}` : '');
const prName = (run: Run): string =>
  run.prNumber ? `Pull request #${run.prNumber}` : 'The pull request';

const OUTCOME: Partial<Record<RunStatus, Outcome>> = {
  awaiting_approval: {
    icon: ShieldQuestion,
    tone: 'text-warning',
    title: () => 'Ready for your approval',
    hint: 'Nothing is pushed yet. Review the changes, then approve to open a pull request.',
  },
  completed: {
    icon: GitPullRequest,
    tone: 'text-link',
    title: (run) => `${prName(run)} is open`,
    hint: 'Review and merge it on GitHub. This run switches to Merged once GitHub reports it.',
  },
  merged: {
    icon: GitMerge,
    tone: 'text-success',
    title: (run) => `${prName(run)} was merged`,
    hint: null,
  },
  closed: {
    icon: GitPullRequestClosed,
    tone: 'text-muted-foreground',
    title: (run) => `${prName(run)} was closed without merging`,
    hint: null,
  },
  failed: {
    icon: CircleX,
    tone: 'text-destructive',
    title: () => 'The run failed',
    hint: null,
  },
};

export const hasOutcome = (run: Run): boolean => run.status in OUTCOME;

/** What the run produced, at the end of the chat: outcome, readable summary and the next step. */
export function ResultCard({ run, onReview }: { run: Run; onReview: () => void }) {
  const outcome = OUTCOME[run.status];
  const { approve } = useRunActions();
  const hasSandbox = run.sandbox.state === 'active';
  const diff = useRunDiff(run.id, { enabled: Boolean(outcome) && hasSandbox });
  if (!outcome) return null;

  const Icon = outcome.icon;
  const files = diff.data?.files ?? [];
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  const body = run.status === 'failed' ? run.error : run.summary;

  return (
    <Card className="gap-4 py-5 shadow-xs">
      <CardHeader className="gap-1 px-5">
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon aria-hidden="true" className={cn('size-5 shrink-0', outcome.tone)} />
          {outcome.title(run)}
        </CardTitle>
        {outcome.hint ? <p className="text-sm text-muted-foreground">{outcome.hint}</p> : null}
      </CardHeader>
      {body ? (
        <CardContent className="px-5">
          <Markdown text={body} className="text-sm" />
        </CardContent>
      ) : null}
      <CardFooter className="flex flex-wrap items-center gap-2 px-5">
        {run.status === 'awaiting_approval' ? (
          <Button
            variant="primary"
            loading={approve.isPending}
            onClick={() => approve.mutate(run.id)}
          >
            Approve &amp; create pull request
          </Button>
        ) : null}
        {run.prUrl && run.status !== 'failed' ? (
          <a
            href={run.prUrl}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({
              variant: run.status === 'completed' ? 'default' : 'outline',
            })}
          >
            <ExternalLink /> Open pull request {pr(run)}
          </a>
        ) : null}
        {hasSandbox && files.length > 0 ? (
          <Button onClick={onReview}>
            Review changes
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              {files.length} file{files.length === 1 ? '' : 's'}
              <Counts additions={additions} deletions={deletions} />
            </span>
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );
}

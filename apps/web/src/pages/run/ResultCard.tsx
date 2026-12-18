import type { ReadinessItem, ReadinessStatus, Run, RunStatus } from '@openfix/shared';
import {
  CircleCheck,
  CircleMinus,
  CircleX,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  Lightbulb,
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

const READINESS_STYLE: Record<ReadinessStatus, { icon: LucideIcon; tone: string; label: string }> =
  {
    pass: { icon: CircleCheck, tone: 'text-success', label: 'Passed' },
    fail: { icon: CircleX, tone: 'text-destructive', label: 'Failed' },
    skipped: { icon: CircleMinus, tone: 'text-muted-foreground', label: 'Skipped' },
    recommended: { icon: Lightbulb, tone: 'text-warning', label: 'Recommended' },
  };

/** The checks the agents ran before finishing, and what they only recommend. */
function ReadinessList({ items }: { items: ReadinessItem[] }) {
  return (
    <section aria-label="Production readiness" className="grid gap-2">
      <h3 className="text-sm font-medium">Production readiness</h3>
      <ul className="grid gap-1.5 text-sm">
        {items.map((item, index) => {
          const style = READINESS_STYLE[item.status];
          const Icon = style.icon;
          return (
            <li key={`${item.check}-${index}`} className="flex items-start gap-2">
              <Icon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', style.tone)} />
              <span className="min-w-0">
                <span className="sr-only">{style.label}: </span>
                <span className="font-medium">{item.check}</span>
                {item.note ? <span className="text-muted-foreground"> · {item.note}</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export const hasOutcome = (run: Run): boolean => run.status in OUTCOME;

/** What the run produced, at the end of the chat: outcome, readable summary and the next step. */
export function ResultCard({
  run,
  readiness = [],
  onReview,
}: {
  run: Run;
  readiness?: ReadinessItem[];
  onReview: () => void;
}) {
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
      {readiness.length > 0 && run.status !== 'failed' ? (
        <CardContent className="px-5">
          <ReadinessList items={readiness} />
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

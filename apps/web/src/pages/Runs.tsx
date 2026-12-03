import { Link, useNavigate } from 'react-router-dom';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useRuns } from '../api/hooks';
import { RUN_STATUS_META, formatCompact, formatDuration, relativeTime } from '../lib/format';
import { EmptyState, PageHead, Panel, QueryBoundary, StatusDot } from '../ui';

export function RunsPage() {
  const runs = useRuns();
  const navigate = useNavigate();
  const rows = runs.data ?? [];

  return (
    <>
      <PageHead
        title="Fix runs"
        sub="Every run works in its own sandbox. Open one to watch it, chat with the agent or review the diff."
      />
      <Panel title={`${rows.length} run${rows.length === 1 ? '' : 's'}`} flush>
        <QueryBoundary query={runs}>
          {rows.length === 0 ? (
            <EmptyState>
              No fix runs yet. Start one from{' '}
              <Link to="/findings" className="text-primary underline-offset-4 hover:underline">
                Findings
              </Link>
              .
            </EmptyState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5">Status</TableHead>
                  <TableHead>Application</TableHead>
                  <TableHead>Findings</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead>Tokens</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Started</TableHead>
                  <TableHead className="pr-5">PR</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((run) => {
                  const meta = RUN_STATUS_META[run.status];
                  const end = run.finishedAt ? new Date(run.finishedAt).getTime() : Date.now();
                  return (
                    <TableRow
                      key={run.id}
                      className="cursor-pointer"
                      onClick={() => navigate(`/runs/${run.id}`)}
                    >
                      <TableCell className="pl-5">
                        <span className="inline-flex items-center gap-2">
                          <StatusDot tone={meta.tone} />
                          <Link to={`/runs/${run.id}`} className="font-medium hover:underline">
                            {meta.label}
                          </Link>
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        {run.resourceName}
                        <div className="text-xs text-muted-foreground">{run.repoFullName}</div>
                      </TableCell>
                      <TableCell className="tabular-nums">{run.findingIds.length}</TableCell>
                      <TableCell className="text-muted-foreground">{run.trigger}</TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">
                        {formatCompact(run.usage.inputTokens + run.usage.outputTokens)}
                      </TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">
                        {run.startedAt
                          ? formatDuration(end - new Date(run.startedAt).getTime())
                          : '–'}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {relativeTime(run.createdAt)}
                      </TableCell>
                      <TableCell className="pr-5">
                        {run.prUrl ? (
                          <a
                            href={run.prUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-primary underline-offset-4 hover:underline"
                            onClick={(event) => event.stopPropagation()}
                          >
                            #{run.prNumber}
                          </a>
                        ) : (
                          <span className="text-muted-foreground">–</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </QueryBoundary>
      </Panel>
    </>
  );
}

import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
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
import { relativeTime } from '../lib/format';
import { matchesFilter, runResult, type RunFilter } from '../lib/run';
import { EmptyState, PageHead, QueryBoundary, RunStatusBadge, Segmented, linkClass } from '../ui';

const FILTER_LABEL: Record<RunFilter, string> = {
  all: 'All',
  'needs-you': 'Needs you',
  active: 'Active',
  finished: 'Finished',
};

const EMPTY_TEXT: Record<RunFilter, string> = {
  all: 'No runs yet. Start one from the findings.',
  'needs-you': 'Nothing waits for you.',
  active: 'No run is working right now.',
  finished: 'No finished runs yet.',
};

export function RunsPage() {
  const runs = useRuns();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<RunFilter>('all');
  const all = runs.data ?? [];
  const rows = all.filter((run) => matchesFilter(run, filter));
  const count = (id: RunFilter): number => all.filter((run) => matchesFilter(run, id)).length;

  return (
    <>
      <PageHead title="Runs" />
      <Segmented
        label="Filter runs"
        value={filter}
        onChange={setFilter}
        items={(Object.keys(FILTER_LABEL) as RunFilter[]).map((id) => ({
          id,
          label: (
            <>
              {FILTER_LABEL[id]}
              {id !== 'all' && count(id) > 0 ? (
                <span className="text-muted-foreground tabular-nums">{count(id)}</span>
              ) : null}
            </>
          ),
        }))}
      />
      <QueryBoundary query={runs}>
        {rows.length === 0 ? (
          <EmptyState
            action={
              filter === 'all' ? (
                <Link to="/findings" className={linkClass}>
                  Go to findings
                </Link>
              ) : undefined
            }
          >
            {EMPTY_TEXT[filter]}
          </EmptyState>
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5">Application</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Result</TableHead>
                  <TableHead className="pr-5 text-right">Started</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((run) => {
                  const result = runResult(run);
                  return (
                    <TableRow
                      key={run.id}
                      className="cursor-pointer"
                      onClick={() => navigate(`/runs/${run.id}`)}
                    >
                      <TableCell className="pl-5">
                        <Link
                          to={`/runs/${run.id}`}
                          className="font-medium hover:underline"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {run.resourceName}
                        </Link>
                        <div className="text-xs text-muted-foreground">
                          {run.findingIds.length} finding{run.findingIds.length === 1 ? '' : 's'} ·{' '}
                          {run.repoFullName}
                        </div>
                      </TableCell>
                      <TableCell>
                        <RunStatusBadge status={run.status} />
                      </TableCell>
                      <TableCell className="hidden max-w-sm md:table-cell">
                        <div className="flex min-w-0 items-center gap-3">
                          {run.prUrl ? (
                            <a
                              href={run.prUrl}
                              target="_blank"
                              rel="noreferrer"
                              className={`${linkClass} inline-flex shrink-0 items-center gap-1`}
                              onClick={(event) => event.stopPropagation()}
                            >
                              #{run.prNumber} <ExternalLink className="size-3" />
                            </a>
                          ) : null}
                          {result ? (
                            <span
                              className={`truncate text-sm ${run.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}
                              title={result}
                            >
                              {result}
                            </span>
                          ) : !run.prUrl ? (
                            <span className="text-muted-foreground">–</span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="pr-5 text-right text-muted-foreground">
                        {relativeTime(run.createdAt)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryBoundary>
    </>
  );
}

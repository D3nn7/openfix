import { Link, useNavigate } from 'react-router-dom';
import { useRuns } from '../api/hooks';
import { RUN_STATUS_META, formatCompact, formatDuration, relativeTime } from '../lib/format';
import { Box, EmptyState, PageHead, QueryBoundary, StatusDot } from '../ui';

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
      <Box title={`${rows.length} run${rows.length === 1 ? '' : 's'}`}>
        <QueryBoundary query={runs}>
          {rows.length === 0 ? (
            <EmptyState>
              No fix runs yet. Start one from <Link to="/findings">Findings</Link>.
            </EmptyState>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Application</th>
                    <th>Findings</th>
                    <th>Trigger</th>
                    <th>Tokens</th>
                    <th>Duration</th>
                    <th>Started</th>
                    <th>PR</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((run) => {
                    const meta = RUN_STATUS_META[run.status];
                    const end = run.finishedAt ? new Date(run.finishedAt).getTime() : Date.now();
                    return (
                      <tr
                        key={run.id}
                        className="clickable"
                        onClick={() => navigate(`/runs/${run.id}`)}
                      >
                        <td className="nowrap">
                          <StatusDot tone={meta.tone} />
                          <Link to={`/runs/${run.id}`}>{meta.label}</Link>
                        </td>
                        <td>
                          {run.resourceName}
                          <div className="cell-sub">{run.repoFullName}</div>
                        </td>
                        <td>{run.findingIds.length}</td>
                        <td className="dim">{run.trigger}</td>
                        <td className="dim nowrap">
                          {formatCompact(run.usage.inputTokens + run.usage.outputTokens)}
                        </td>
                        <td className="dim nowrap">
                          {run.startedAt
                            ? formatDuration(end - new Date(run.startedAt).getTime())
                            : '–'}
                        </td>
                        <td className="faint nowrap">{relativeTime(run.createdAt)}</td>
                        <td>
                          {run.prUrl ? (
                            <a
                              href={run.prUrl}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(event) => event.stopPropagation()}
                            >
                              #{run.prNumber}
                            </a>
                          ) : (
                            <span className="faint">–</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </QueryBoundary>
      </Box>
    </>
  );
}

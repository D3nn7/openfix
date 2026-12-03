import { SEVERITIES, type Severity } from '@openfix/shared';
import { Link, useNavigate } from 'react-router-dom';
import { useDashboard, useHealth, useSourceActions, useSources } from '../api/hooks';
import { RUN_STATUS_META, relativeTime } from '../lib/format';
import {
  Box,
  Button,
  EmptyState,
  Notice,
  PageHead,
  QueryBoundary,
  SeverityBadge,
  StatusDot,
  useToast,
  type DotTone,
} from '../ui';

const BAR_WIDTH = 24;
const HEALTH_TONE: Record<string, DotTone> = {
  ok: 'ok',
  warn: 'warn',
  error: 'error',
  unconfigured: 'unconfigured',
};

export function DashboardPage() {
  const dashboard = useDashboard();
  const health = useHealth();
  const sources = useSources();
  const { check } = useSourceActions();
  const navigate = useNavigate();
  const toast = useToast();

  const checkAll = async (): Promise<void> => {
    const enabled = (sources.data ?? []).filter((source) => source.enabled);
    await Promise.all(enabled.map((source) => check.mutateAsync(source.id)));
    toast.success(enabled.length === 1 ? 'Check queued' : `${enabled.length} checks queued`);
  };

  const severities = [...SEVERITIES].reverse();
  const counts = dashboard.data?.openBySeverity ?? ({} as Record<Severity, number>);
  const max = Math.max(1, ...severities.map((severity) => counts[severity] ?? 0));

  return (
    <>
      <PageHead
        title="Dashboard"
        sub={`Last check ${relativeTime(dashboard.data?.lastCheckAt)}`}
        actions={
          <Button
            loading={check.isPending}
            disabled={(sources.data ?? []).length === 0}
            onClick={() => void checkAll()}
          >
            Check now
          </Button>
        }
      />
      <QueryBoundary query={dashboard}>
        {dashboard.data ? (
          <>
            {(sources.data ?? []).length === 0 && !sources.isPending ? (
              <Notice tone="info">
                No source connected yet. <Link to="/settings/sources">Add Coolify</Link> to start
                checking.
              </Notice>
            ) : null}
            <div className="stats">
              <div className="stat">
                <span className="value">
                  {severities.reduce((sum, severity) => sum + (counts[severity] ?? 0), 0)}
                </span>
                <span className="label">open findings</span>
              </div>
              <div className="stat">
                <span className="value">{dashboard.data.resources.total}</span>
                <span className="label">
                  applications ({dashboard.data.resources.excluded} excluded)
                </span>
              </div>
              <div className="stat">
                <span className="value">{dashboard.data.runs.active}</span>
                <span className="label">fix runs active</span>
              </div>
              <div className="stat">
                <span className="value">{dashboard.data.runs.last24h}</span>
                <span className="label">runs in 24h</span>
              </div>
            </div>
            <div className="grid-2">
              <Box title="Open findings">
                <div className="stack-sm">
                  {severities.map((severity) => {
                    const value = counts[severity] ?? 0;
                    const filled = Math.round((value / max) * BAR_WIDTH);
                    return (
                      <div key={severity} className="row" style={{ gap: '1ch' }}>
                        <SeverityBadge severity={severity} />
                        <span className="bar" aria-hidden="true">
                          {'█'.repeat(filled)}
                          <span className="empty">{'░'.repeat(BAR_WIDTH - filled)}</span>
                        </span>
                        <span>{value}</span>
                      </div>
                    );
                  })}
                </div>
              </Box>
              <Box title="System">
                <QueryBoundary query={health}>
                  <div className="stack-sm">
                    {(health.data ?? []).map((component) => (
                      <div key={component.id} className="row" style={{ gap: 0 }}>
                        <StatusDot
                          tone={HEALTH_TONE[component.status] ?? 'idle'}
                          label={component.status}
                        />
                        <span style={{ width: '18ch' }}>{component.label}</span>
                        <span className="dim truncate grow">{component.detail}</span>
                      </div>
                    ))}
                  </div>
                </QueryBoundary>
              </Box>
            </div>
            <Box
              title="Recent findings"
              actions={
                <Link to="/findings" className="dim">
                  all
                </Link>
              }
            >
              {dashboard.data.recentFindings.length === 0 ? (
                <EmptyState>No open findings. Everything looks good.</EmptyState>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <tbody>
                      {dashboard.data.recentFindings.map((finding) => (
                        <tr
                          key={finding.id}
                          className="clickable"
                          onClick={() => navigate('/findings')}
                        >
                          <td>
                            <SeverityBadge severity={finding.severity} />
                          </td>
                          <td>{finding.title}</td>
                          <td className="dim">{finding.resourceName}</td>
                          <td className="faint nowrap">{relativeTime(finding.lastSeenAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Box>
            <Box
              title="Recent fix runs"
              actions={
                <Link to="/runs" className="dim">
                  all
                </Link>
              }
            >
              {dashboard.data.recentRuns.length === 0 ? (
                <EmptyState>No fix runs yet. Pick a finding and start one.</EmptyState>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <tbody>
                      {dashboard.data.recentRuns.map((run) => (
                        <tr
                          key={run.id}
                          className="clickable"
                          onClick={() => navigate(`/runs/${run.id}`)}
                        >
                          <td className="nowrap">
                            <StatusDot tone={RUN_STATUS_META[run.status].tone} />
                            {RUN_STATUS_META[run.status].label}
                          </td>
                          <td>{run.resourceName}</td>
                          <td className="dim">{run.repoFullName}</td>
                          <td className="faint nowrap">{relativeTime(run.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Box>
          </>
        ) : null}
      </QueryBoundary>
    </>
  );
}

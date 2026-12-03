import { SEVERITIES, type Severity } from '@openfix/shared';
import { Activity, Bug, Clock, Package } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import { useDashboard, useHealth, useSourceActions, useSources } from '../api/hooks';
import { RUN_STATUS_META, relativeTime } from '../lib/format';
import {
  AsciiBar,
  Button,
  EmptyState,
  Notice,
  PageHead,
  Panel,
  QueryBoundary,
  SeverityBadge,
  Stat,
  StatGrid,
  StatusDot,
  severityText,
  useToast,
  type DotTone,
} from '../ui';

const HEALTH_TONE: Record<string, DotTone> = {
  ok: 'ok',
  warn: 'warn',
  error: 'error',
  unconfigured: 'unconfigured',
};

const LINK =
  'text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline';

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
            variant="primary"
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
                No source connected yet.{' '}
                <Link to="/settings/sources" className="underline underline-offset-4">
                  Add Coolify
                </Link>{' '}
                to start checking.
              </Notice>
            ) : null}
            <StatGrid>
              <Stat
                icon={Bug}
                value={severities.reduce((sum, severity) => sum + (counts[severity] ?? 0), 0)}
                label="open findings"
              />
              <Stat
                icon={Package}
                value={dashboard.data.resources.total}
                label={`applications (${dashboard.data.resources.excluded} excluded)`}
              />
              <Stat icon={Activity} value={dashboard.data.runs.active} label="fix runs active" />
              <Stat icon={Clock} value={dashboard.data.runs.last24h} label="runs in 24h" />
            </StatGrid>
            <div className="grid gap-6 lg:grid-cols-2">
              <Panel title="Open findings">
                <ul className="grid gap-2.5">
                  {severities.map((severity) => {
                    const value = counts[severity] ?? 0;
                    return (
                      <li key={severity} className="flex items-center gap-3">
                        <SeverityBadge severity={severity} />
                        <AsciiBar value={value} max={max} tone={severityText[severity]} />
                        <span className="text-sm tabular-nums">{value}</span>
                      </li>
                    );
                  })}
                </ul>
              </Panel>
              <Panel title="System">
                <QueryBoundary query={health}>
                  <ul className="grid gap-2.5">
                    {(health.data ?? []).map((component) => (
                      <li key={component.id} className="flex items-center gap-3 text-sm">
                        <StatusDot
                          tone={HEALTH_TONE[component.status] ?? 'idle'}
                          label={component.status}
                        />
                        <span className="w-36 shrink-0">{component.label}</span>
                        <span className="min-w-0 flex-1 truncate text-muted-foreground">
                          {component.detail}
                        </span>
                      </li>
                    ))}
                  </ul>
                </QueryBoundary>
              </Panel>
            </div>
            <Panel
              title="Recent findings"
              flush
              actions={
                <Link to="/findings" className={LINK}>
                  View all
                </Link>
              }
            >
              {dashboard.data.recentFindings.length === 0 ? (
                <EmptyState>No open findings. Everything looks good.</EmptyState>
              ) : (
                <Table>
                  <TableBody>
                    {dashboard.data.recentFindings.map((finding) => (
                      <TableRow
                        key={finding.id}
                        className="cursor-pointer"
                        onClick={() => navigate('/findings')}
                      >
                        <TableCell className="pl-5">
                          <SeverityBadge severity={finding.severity} />
                        </TableCell>
                        <TableCell className="whitespace-normal">{finding.title}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {finding.resourceName}
                        </TableCell>
                        <TableCell className="pr-5 text-right text-muted-foreground">
                          {relativeTime(finding.lastSeenAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Panel>
            <Panel
              title="Recent fix runs"
              flush
              actions={
                <Link to="/runs" className={LINK}>
                  View all
                </Link>
              }
            >
              {dashboard.data.recentRuns.length === 0 ? (
                <EmptyState>No fix runs yet. Pick a finding and start one.</EmptyState>
              ) : (
                <Table>
                  <TableBody>
                    {dashboard.data.recentRuns.map((run) => (
                      <TableRow
                        key={run.id}
                        className="cursor-pointer"
                        onClick={() => navigate(`/runs/${run.id}`)}
                      >
                        <TableCell className="pl-5">
                          <span className="inline-flex items-center gap-2">
                            <StatusDot tone={RUN_STATUS_META[run.status].tone} />
                            {RUN_STATUS_META[run.status].label}
                          </span>
                        </TableCell>
                        <TableCell>{run.resourceName}</TableCell>
                        <TableCell className="text-muted-foreground">{run.repoFullName}</TableCell>
                        <TableCell className="pr-5 text-right text-muted-foreground">
                          {relativeTime(run.createdAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Panel>
          </>
        ) : null}
      </QueryBoundary>
    </>
  );
}

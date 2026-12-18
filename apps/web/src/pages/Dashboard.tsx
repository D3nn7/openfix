import { SEVERITIES, type Finding, type Severity } from '@openfix/shared';
import { ArrowRight, ChevronRight, CircleAlert, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item';
import {
  useDashboard,
  useFindings,
  useHealth,
  useResources,
  useRuns,
  useSourceActions,
  useSources,
} from '../api/hooks';
import { FixDialog } from '../forms/FixDialog';
import { problems, settingsPathFor } from '../lib/health';
import { relativeTime } from '../lib/format';
import { needsYou, runResult } from '../lib/run';
import {
  Button,
  EmptyState,
  PageHead,
  Panel,
  QueryBoundary,
  RunStatusBadge,
  SeverityBadge,
  StatusDot,
  linkClass,
  severityText,
  useToast,
} from '../ui';
import { cn } from '@/lib/utils';
import { useFindingSelection } from './findings/useFindingSelection';

function HealthAlert() {
  const health = useHealth();
  const broken = problems(health.data ?? []);
  if (broken.length === 0) return null;
  return (
    <Alert variant="destructive" className="items-start">
      <CircleAlert />
      <AlertTitle>
        {broken.length === 1
          ? 'One thing needs attention'
          : `${broken.length} things need attention`}
      </AlertTitle>
      <AlertDescription>
        <ul className="grid gap-1 text-foreground">
          {broken.map((component) => {
            const path = settingsPathFor(component.id);
            return (
              <li key={component.id} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{component.label}</span>
                <span className="text-muted-foreground">{component.detail}</span>
                {path ? (
                  <Link to={path} className={linkClass}>
                    Open settings
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

function NeedsYou() {
  const runs = useRuns();
  const dayAgo = Date.now() - 24 * 3_600_000;
  const rows = (runs.data ?? []).filter(
    (run) =>
      needsYou(run) || (run.status === 'failed' && new Date(run.createdAt).getTime() > dayAgo),
  );
  if (rows.length === 0) return null;
  return (
    <Panel title="Needs you" flush>
      <ItemGroup>
        {rows.map((run) => (
          <Item
            key={run.id}
            asChild
            size="sm"
            className="rounded-none border-0 border-b last:border-b-0"
          >
            <Link to={`/runs/${run.id}`}>
              <ItemContent>
                <ItemTitle>{run.resourceName}</ItemTitle>
                <ItemDescription className="truncate">
                  {runResult(run) ?? run.repoFullName}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <RunStatusBadge status={run.status} />
                <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
              </ItemActions>
            </Link>
          </Item>
        ))}
      </ItemGroup>
    </Panel>
  );
}

function OpenFindings({ onFix }: { onFix: (findings: Finding[]) => void }) {
  const dashboard = useDashboard();
  const findings = useFindings({ status: 'open', awaitingFix: false, limit: 500 });
  const resources = useResources();
  const resourceById = useMemo(
    () => new Map((resources.data ?? []).map((resource) => [resource.id, resource])),
    [resources.data],
  );
  const rows = useMemo(() => findings.data ?? [], [findings.data]);
  const selection = useFindingSelection(rows, resourceById);
  const fixable = rows.filter(selection.isFixable);
  const counts: Partial<Record<Severity, number>> = dashboard.data?.openBySeverity ?? {};
  const total = Object.values(counts).reduce((sum, value) => sum + (value ?? 0), 0);
  const max = Math.max(1, ...Object.values(counts).map((value) => value ?? 0));
  const waitingForFix = dashboard.data?.awaitingFix ?? 0;
  const notFixable = dashboard.data?.notFixable;

  return (
    <Panel
      title="Open findings"
      description={total > 0 ? `${total} in total` : undefined}
      flush
      actions={
        fixable.length > 0 ? (
          <Button small variant="primary" onClick={() => onFix(fixable)}>
            {`Fix all ${fixable.length}`}
          </Button>
        ) : null
      }
    >
      <>
        {total === 0 ? (
          <EmptyState>
            {waitingForFix > 0
              ? 'Nothing needs fixing right now.'
              : 'No open findings. Everything looks good.'}
          </EmptyState>
        ) : (
          <ul>
            {[...SEVERITIES].reverse().map((severity) => {
              const value = counts[severity] ?? 0;
              if (value === 0) return null;
              return (
                <li key={severity} className="border-b last:border-b-0">
                  <Link
                    to={`/findings?severity=${severity}`}
                    className="flex items-center gap-4 px-5 py-3 hover:bg-accent/50"
                  >
                    <SeverityBadge severity={severity} />
                    <span aria-hidden="true" className="h-1.5 flex-1 rounded-sm bg-muted">
                      <span
                        className={cn('block h-full rounded-sm bg-current', severityText[severity])}
                        style={{ width: `${Math.max(6, (value / max) * 100)}%` }}
                      />
                    </span>
                    <span className="w-8 text-right text-lg font-semibold tabular-nums">
                      {value}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {waitingForFix > 0 ? (
          <Link
            to="/findings?section=waiting"
            className="flex items-center justify-between gap-3 border-t px-5 py-3 text-sm text-muted-foreground hover:bg-accent/50 hover:text-foreground"
          >
            <span>
              <span className="font-medium tabular-nums">{waitingForFix}</span> cannot be fixed now
              {notFixable ? (
                <span className="ml-2 text-xs">
                  {[
                    notFixable.noUpstreamFix > 0
                      ? `${notFixable.noUpstreamFix} no upstream fix`
                      : '',
                    notFixable.blocked > 0 ? `${notFixable.blocked} blocked` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              ) : null}
            </span>
            <ChevronRight aria-hidden="true" className="size-4" />
          </Link>
        ) : null}
      </>
    </Panel>
  );
}

const IMAGE_ROWS = [
  { key: 'hardened', label: 'Hardened', tone: 'ok' },
  { key: 'partial', label: 'Partly', tone: 'warn' },
  { key: 'standard', label: 'Standard', tone: 'error' },
  { key: 'unknown', label: 'Unknown', tone: 'idle' },
] as const;

/** Whether the applications are built from hardened base images. Only shown while the setting is on. */
function HardenedImages() {
  const dashboard = useDashboard();
  const summary = dashboard.data?.hardenedImages;
  if (!summary) return null;
  const checked = summary.applications - summary.pending;
  return (
    <Panel
      title="Hardened images"
      description={`Registry ${summary.registry}`}
      className="lg:col-span-2"
      actions={
        <Link
          to="/applications?images=not-hardened"
          className="text-sm text-muted-foreground hover:text-foreground hover:underline"
        >
          Show applications
        </Link>
      }
    >
      {summary.applications === 0 ? (
        <p className="text-sm text-muted-foreground">No applications to check yet.</p>
      ) : (
        <div className="grid gap-4">
          <p className="text-sm">
            <span className="text-lg font-semibold tabular-nums">{summary.hardened}</span> of{' '}
            <span className="tabular-nums">{summary.applications}</span>{' '}
            {summary.applications === 1 ? 'application uses' : 'applications use'} hardened images.
          </p>
          <div
            role="img"
            aria-label={`${summary.hardened} hardened, ${summary.partial} partly, ${summary.standard} standard, ${summary.unknown} unknown`}
            className="flex h-1.5 overflow-hidden rounded-sm bg-muted"
          >
            {IMAGE_ROWS.map((row) =>
              summary[row.key] > 0 ? (
                <span
                  key={row.key}
                  className={cn(
                    'h-full',
                    row.tone === 'ok' && 'bg-success',
                    row.tone === 'warn' && 'bg-warning',
                    row.tone === 'error' && 'bg-destructive',
                    row.tone === 'idle' && 'bg-muted-foreground/40',
                  )}
                  style={{ width: `${(summary[row.key] / summary.applications) * 100}%` }}
                />
              ) : null,
            )}
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {IMAGE_ROWS.map((row) => (
              <li key={row.key} className="inline-flex items-center gap-2">
                <StatusDot tone={row.tone} />
                <span className="text-muted-foreground">{row.label}</span>
                <span className="font-medium tabular-nums">{summary[row.key]}</span>
              </li>
            ))}
            {summary.pending > 0 ? (
              <li className="inline-flex items-center gap-2 text-muted-foreground">
                {`${summary.pending} not checked yet`}
              </li>
            ) : null}
          </ul>
          {checked === 0 ? (
            <p className="text-xs text-muted-foreground">
              The first check runs shortly. You can also start one from an application.
            </p>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

function RecentRuns() {
  const dashboard = useDashboard();
  const rows = (dashboard.data?.recentRuns ?? []).slice(0, 5);
  return (
    <Panel
      title="Recent runs"
      flush
      actions={
        <Link
          to="/runs"
          className="text-sm text-muted-foreground hover:text-foreground hover:underline"
        >
          View all
        </Link>
      }
    >
      {rows.length === 0 ? (
        <EmptyState>No runs yet. Pick a finding and start a fix.</EmptyState>
      ) : (
        <ItemGroup>
          {rows.map((run) => (
            <Item
              key={run.id}
              asChild
              size="sm"
              className="rounded-none border-0 border-b last:border-b-0"
            >
              <Link to={`/runs/${run.id}`}>
                <ItemContent>
                  <ItemTitle>{run.resourceName}</ItemTitle>
                  <ItemDescription>{relativeTime(run.createdAt)}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <RunStatusBadge status={run.status} />
                </ItemActions>
              </Link>
            </Item>
          ))}
        </ItemGroup>
      )}
    </Panel>
  );
}

export function DashboardPage() {
  const dashboard = useDashboard();
  const sources = useSources();
  const { check } = useSourceActions();
  const toast = useToast();
  const [fixing, setFixing] = useState<Finding[] | null>(null);

  const checkAll = async (): Promise<void> => {
    const enabled = (sources.data ?? []).filter((source) => source.enabled);
    await Promise.all(enabled.map((source) => check.mutateAsync(source.id)));
    toast.success(enabled.length === 1 ? 'Check started' : `${enabled.length} checks started`);
  };

  const noSource = !sources.isPending && (sources.data ?? []).length === 0;

  return (
    <>
      <PageHead
        title="Overview"
        sub={`Last check ${relativeTime(dashboard.data?.lastCheckAt)}`}
        actions={
          <Button
            loading={check.isPending}
            disabled={(sources.data ?? []).length === 0}
            onClick={() => void checkAll()}
          >
            <RefreshCw /> Check now
          </Button>
        }
      />
      <QueryBoundary query={dashboard}>
        {noSource ? (
          <EmptyState
            action={
              <Link to="/settings/sources" className={linkClass}>
                Connect Coolify
              </Link>
            }
          >
            No source is connected yet. Connect Coolify so OpenFix can start checking.
          </EmptyState>
        ) : (
          <>
            <HealthAlert />
            <NeedsYou />
            <div className="grid gap-6 lg:grid-cols-2">
              <OpenFindings onFix={setFixing} />
              <RecentRuns />
              <HardenedImages />
            </div>
          </>
        )}
      </QueryBoundary>
      {fixing ? <FixDialog findings={fixing} onClose={() => setFixing(null)} /> : null}
    </>
  );
}

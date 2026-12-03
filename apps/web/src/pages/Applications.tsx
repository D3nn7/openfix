import type { Finding, Resource, Run } from '@openfix/shared';
import { AppWindow, Check, Database, GitBranch, Layers, ShieldOff } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '@/components/ui/card';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useFindings, useResources, useRuns } from '../api/hooks';
import { RESOURCE_KIND_LABEL, countBySeverity, statusTone } from '../lib/resource';
import { RUN_STATUS_META, relativeTime } from '../lib/format';
import {
  EmptyState,
  Field,
  Input,
  PageHead,
  QueryBoundary,
  Select,
  SeverityCounts,
  StatusDot,
} from '../ui';

const KIND_ICON = { application: AppWindow, service: Layers, database: Database } as const;

type Filter = 'all' | 'findings' | 'fixable' | 'excluded';

function matches(filter: Filter, resource: Resource): boolean {
  switch (filter) {
    case 'findings':
      return resource.openFindings > 0;
    case 'fixable':
      return resource.fixable && !resource.excluded;
    case 'excluded':
      return resource.excluded;
    default:
      return true;
  }
}

export function ApplicationsPage() {
  const resources = useResources();
  const findings = useFindings({ status: 'open', limit: 500 });
  const runs = useRuns();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const severityByResource = useMemo(() => {
    const groups = new Map<string, Finding[]>();
    for (const finding of findings.data ?? []) {
      groups.set(finding.resourceId, [...(groups.get(finding.resourceId) ?? []), finding]);
    }
    return new Map([...groups].map(([id, list]) => [id, countBySeverity(list)]));
  }, [findings.data]);

  const lastRunByResource = useMemo(() => {
    const latest = new Map<string, Run>();
    for (const run of runs.data ?? [])
      if (!latest.has(run.resourceId)) latest.set(run.resourceId, run);
    return latest;
  }, [runs.data]);

  const rows = (resources.data ?? [])
    .filter((resource) => matches(filter, resource))
    .filter((resource) =>
      `${resource.name} ${resource.repoFullName ?? ''}`.toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) => b.openFindings - a.openFindings || a.name.localeCompare(b.name));

  return (
    <>
      <PageHead
        title="Applications"
        sub="Everything your sources discovered. Open one for findings, runs and exclusion."
      />
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <Field label="Search">
          <Input
            value={query}
            placeholder="name or repository"
            onChange={(event) => setQuery(event.target.value)}
          />
        </Field>
        <Field label="Show">
          <Select value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
            <option value="all">All</option>
            <option value="findings">With open findings</option>
            <option value="fixable">Ready to fix</option>
            <option value="excluded">Excluded</option>
          </Select>
        </Field>
      </div>
      <QueryBoundary query={resources}>
        {rows.length === 0 ? (
          <EmptyState>
            {(resources.data ?? []).length === 0
              ? 'Nothing discovered yet. Connect a source and run a check.'
              : 'No application matches.'}
          </EmptyState>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {rows.map((resource) => {
              const Icon = KIND_ICON[resource.kind];
              const counts = severityByResource.get(resource.id) ?? {};
              const lastRun = lastRunByResource.get(resource.id);
              return (
                <li key={resource.id} className="min-w-0">
                  <Card
                    className={cn(
                      'h-full gap-4 p-5 shadow-none transition-colors hover:border-primary/50',
                      resource.excluded && 'opacity-75',
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                          <Icon className="size-[18px]" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <h2 className="truncate text-base font-semibold">{resource.name}</h2>
                          <p className="truncate text-xs text-muted-foreground">
                            {RESOURCE_KIND_LABEL[resource.kind]} · {resource.sourceName}
                          </p>
                        </div>
                      </div>
                      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                        <StatusDot tone={statusTone(resource.status)} />
                        {resource.status}
                      </span>
                    </div>

                    {resource.repoFullName ? (
                      <p className="flex items-center gap-1.5">
                        <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 truncate font-mono text-xs">
                          {resource.repoFullName}
                          {resource.gitBranch ? `@${resource.gitBranch}` : ''}
                        </span>
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">No repository linked</p>
                    )}

                    <div className="grid min-h-7 content-center gap-2">
                      {resource.openFindings > 0 ? (
                        <SeverityCounts counts={counts} />
                      ) : (
                        <p className="flex items-center gap-1.5 text-sm text-success">
                          <Check className="size-4" aria-hidden="true" /> No open findings
                        </p>
                      )}
                      {lastRun ? (
                        <Link
                          to={`/runs/${lastRun.id}`}
                          className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                        >
                          <StatusDot tone={RUN_STATUS_META[lastRun.status].tone} />
                          Run {RUN_STATUS_META[lastRun.status].label} ·{' '}
                          {relativeTime(lastRun.createdAt)}
                        </Link>
                      ) : null}
                    </div>

                    <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
                      {resource.excluded ? (
                        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                          <ShieldOff className="size-3.5" aria-hidden="true" /> Excluded
                        </span>
                      ) : resource.fixable ? (
                        <span className="text-xs font-medium text-success">Ready to fix</span>
                      ) : (
                        <span
                          className="text-xs text-muted-foreground"
                          title={resource.fixableReason ?? undefined}
                        >
                          Not fixable
                        </span>
                      )}
                      <Link
                        to={`/applications/${resource.id}`}
                        className={buttonVariants({ variant: 'outline', size: 'sm' })}
                      >
                        Details
                      </Link>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </QueryBoundary>
    </>
  );
}

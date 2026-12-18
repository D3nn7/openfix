import type { Finding, Resource, Run } from '@openfix/shared';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  useFindings,
  useHardenedImages,
  useResourceActions,
  useResources,
  useRuns,
} from '../api/hooks';
import { ApplicationDialog } from '../forms/ApplicationDialog';
import { ExcludeDialog } from '../forms/ExcludeDialog';
import {
  IMAGE_STATUS_LABEL,
  IMAGE_STATUS_TONE,
  analysisLabel,
  imageSummary,
} from '../lib/fixability';
import { relativeTime } from '../lib/format';
import { RESOURCE_KIND_LABEL, countBySeverity, statusTone } from '../lib/resource';
import {
  Button,
  EmptyState,
  PageHead,
  QueryBoundary,
  RunStatusBadge,
  Segmented,
  SeverityCounts,
  StatusDot,
  linkClass,
} from '../ui';

type Filter = 'all' | 'findings' | 'excluded' | 'not-hardened';

function matches(filter: Filter, resource: Resource): boolean {
  switch (filter) {
    case 'findings':
      return resource.openFindings > 0;
    case 'excluded':
      return resource.excluded;
    case 'not-hardened':
      return resource.imageCheck !== null && resource.imageCheck.status !== 'hardened';
    default:
      return true;
  }
}

export function ApplicationsPage() {
  const resources = useResources();
  const findings = useFindings({ status: 'open', awaitingFix: false, limit: 500 });
  const runs = useRuns();
  const { mutate: updateResource, isPending } = useResourceActions();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [params] = useSearchParams();
  const hardened = useHardenedImages();
  const imagesOn = hardened.data?.enabled === true;
  const [filter, setFilter] = useState<Filter>(
    params.get('images') === 'not-hardened' ? 'not-hardened' : 'all',
  );
  const [excluding, setExcluding] = useState<Resource | null>(null);
  const [inspecting, setInspecting] = useState<string | null>(null);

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

  const all = resources.data ?? [];
  const activeFilter: Filter = filter === 'not-hardened' && !imagesOn ? 'all' : filter;
  const rows = all
    .filter((resource) => matches(activeFilter, resource))
    .filter((resource) =>
      `${resource.name} ${resource.repoFullName ?? ''}`.toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) => b.openFindings - a.openFindings || a.name.localeCompare(b.name));
  const inspected = all.find((resource) => resource.id === inspecting) ?? null;
  const excludedCount = all.filter((resource) => resource.excluded).length;

  return (
    <>
      <PageHead title="Applications" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InputGroup className="max-w-sm">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search applications"
            placeholder="Search name or repository"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
        <Segmented
          label="Filter applications"
          value={activeFilter}
          onChange={setFilter}
          items={[
            { id: 'all', label: 'All' },
            { id: 'findings', label: 'With findings' },
            ...(imagesOn ? [{ id: 'not-hardened' as const, label: 'Not hardened' }] : []),
            {
              id: 'excluded',
              label: (
                <>
                  Excluded
                  {excludedCount > 0 ? (
                    <span className="text-muted-foreground tabular-nums">{excludedCount}</span>
                  ) : null}
                </>
              ),
            },
          ]}
        />
      </div>
      <QueryBoundary query={resources}>
        {rows.length === 0 ? (
          <EmptyState
            action={
              all.length === 0 ? (
                <Link to="/settings/sources" className={linkClass}>
                  Connect a source
                </Link>
              ) : undefined
            }
          >
            {all.length === 0
              ? 'Nothing discovered yet. Connect a source and run a check.'
              : 'No application matches.'}
          </EmptyState>
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5">Application</TableHead>
                  <TableHead>Open findings</TableHead>
                  <TableHead className="hidden md:table-cell">Analysis</TableHead>
                  <TableHead className="hidden lg:table-cell">Last run</TableHead>
                  <TableHead className="pr-5 text-right">Fixes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((resource) => {
                  const lastRun = lastRunByResource.get(resource.id);
                  const counts = severityByResource.get(resource.id) ?? {};
                  const blocked = !resource.excluded && !resource.fixable;
                  const analysis = analysisLabel(resource.analysisEnabled, resource.analysis);
                  return (
                    <TableRow
                      key={resource.id}
                      className="cursor-pointer"
                      onClick={() => navigate(`/findings?resource=${resource.id}`)}
                    >
                      <TableCell className="pl-5 whitespace-normal">
                        <Link
                          to={`/findings?resource=${resource.id}`}
                          className="font-medium hover:underline"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {resource.name}
                        </Link>
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5">
                            <StatusDot tone={statusTone(resource.status)} />
                            {resource.status}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            {resource.repoFullName ?? RESOURCE_KIND_LABEL[resource.kind]}
                          </span>
                        </div>
                        {imagesOn && resource.kind === 'application' ? (
                          <div className="mt-1 text-xs">
                            {resource.imageCheck ? (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="inline-flex cursor-help items-center gap-1.5 text-muted-foreground">
                                    <StatusDot
                                      tone={IMAGE_STATUS_TONE[resource.imageCheck.status]}
                                    />
                                    {IMAGE_STATUS_LABEL[resource.imageCheck.status]}
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent>{imageSummary(resource.imageCheck)}</TooltipContent>
                              </Tooltip>
                            ) : (
                              <span className="text-muted-foreground">Images not checked yet</span>
                            )}
                          </div>
                        ) : null}
                        <Button
                          small
                          variant="ghost"
                          className="-ml-2 mt-1 h-7 px-2 text-xs text-muted-foreground"
                          aria-label={`Details of ${resource.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setInspecting(resource.id);
                          }}
                        >
                          Details
                        </Button>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        {resource.openFindings > 0 ? (
                          <SeverityCounts counts={counts} />
                        ) : (
                          <span className="text-sm text-muted-foreground">None</span>
                        )}
                        {resource.awaitingFix > 0 ? (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {`+${resource.awaitingFix} waiting for a fix`}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="hidden whitespace-normal md:table-cell">
                        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                          <StatusDot tone={analysis.tone} />
                          {analysis.text}
                        </span>
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        {lastRun ? (
                          <Link
                            to={`/runs/${lastRun.id}`}
                            className="inline-flex items-center gap-2"
                            onClick={(event) => event.stopPropagation()}
                          >
                            <RunStatusBadge status={lastRun.status} />
                            <span className="text-xs text-muted-foreground">
                              {relativeTime(lastRun.createdAt)}
                            </span>
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">–</span>
                        )}
                      </TableCell>
                      <TableCell className="pr-5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-3">
                          {blocked ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="cursor-help text-xs text-warning underline decoration-dotted underline-offset-4">
                                  Can&apos;t fix
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>{resource.fixableReason}</TooltipContent>
                            </Tooltip>
                          ) : null}
                          <Switch
                            aria-label={`Fixes for ${resource.name}`}
                            checked={!resource.excluded}
                            disabled={isPending}
                            onCheckedChange={(on) =>
                              on
                                ? updateResource({
                                    id: resource.id,
                                    excluded: false,
                                    excludeReason: null,
                                  })
                                : setExcluding(resource)
                            }
                          />
                        </div>
                        {resource.excluded && resource.excludeReason ? (
                          <div className="mt-1 text-xs text-muted-foreground">
                            {resource.excludeReason}
                          </div>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryBoundary>
      {excluding ? <ExcludeDialog resource={excluding} onClose={() => setExcluding(null)} /> : null}
      {inspected ? (
        <ApplicationDialog resource={inspected} onClose={() => setInspecting(null)} />
      ) : null}
    </>
  );
}

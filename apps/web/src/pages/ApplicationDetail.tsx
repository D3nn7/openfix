import type { Finding } from '@openfix/shared';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFindings, useResourceActions, useResources, useRuns } from '../api/hooks';
import { ExcludeDialog } from '../forms/ExcludeDialog';
import { FixDialog } from '../forms/FixDialog';
import { RUN_STATUS_META, formatCompact, relativeTime } from '../lib/format';
import { RESOURCE_KIND_LABEL, countBySeverity, statusTone } from '../lib/resource';
import {
  Button,
  EmptyState,
  PageHead,
  Panel,
  QueryBoundary,
  SeverityCounts,
  StatusDot,
  Toggle,
  linkClass,
} from '../ui';
import { FlatFindings } from './findings/FindingList';
import { useFindingSelection } from './findings/useFindingSelection';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

export function ApplicationDetailPage() {
  const { id = '' } = useParams();
  const resources = useResources();
  const open = useFindings({ status: 'open', resourceId: id });
  const runs = useRuns();
  const { mutate: updateResource } = useResourceActions();
  const [excluding, setExcluding] = useState(false);
  const [fixing, setFixing] = useState<Finding[] | null>(null);

  const resource = (resources.data ?? []).find((entry) => entry.id === id);
  const resourceById = useMemo(
    () => new Map(resource ? [[resource.id, resource]] : []),
    [resource],
  );
  const findingRows = useMemo(() => open.data ?? [], [open.data]);
  const selection = useFindingSelection(findingRows, resourceById);
  const counts = countBySeverity(findingRows);
  const fixable = findingRows.filter(selection.isFixable);
  const resourceRuns = (runs.data ?? []).filter((run) => run.resourceId === id);

  const back = (
    <Link
      to="/applications"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" /> All applications
    </Link>
  );

  if (resources.isSuccess && !resource) {
    return (
      <>
        <PageHead title="Application not found" actions={back} />
        <EmptyState>
          This application no longer exists. It may have been removed in Coolify.
        </EmptyState>
      </>
    );
  }

  return (
    <>
      <PageHead
        title={resource?.name ?? 'Application'}
        sub={
          resource ? `${RESOURCE_KIND_LABEL[resource.kind]} · ${resource.sourceName}` : undefined
        }
        actions={
          <>
            {back}
            {resource ? (
              <Link
                to={`/findings?resource=${resource.id}`}
                className="text-sm text-link underline-offset-4 hover:underline"
              >
                Findings view
              </Link>
            ) : null}
          </>
        }
      />
      <QueryBoundary query={resources}>
        {resource ? (
          <>
            <div className="grid gap-6 lg:grid-cols-2">
              <Panel title="Overview">
                <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
                  <Row label="Status">
                    <span className="inline-flex items-center gap-2">
                      <StatusDot tone={statusTone(resource.status)} />
                      {resource.status}
                    </span>
                  </Row>
                  <Row label="Repository">
                    {resource.repoFullName ? (
                      <span className="font-mono text-xs">{resource.repoFullName}</span>
                    ) : (
                      <span className="text-muted-foreground">Not linked</span>
                    )}
                  </Row>
                  <Row label="Branch">
                    <span className="font-mono text-xs">{resource.gitBranch ?? '–'}</span>
                  </Row>
                  <Row label="Findings">
                    {findingRows.length === 0 ? (
                      <span className="text-muted-foreground">None open</span>
                    ) : (
                      <SeverityCounts counts={counts} />
                    )}
                  </Row>
                  <Row label="Fixing">
                    {resource.fixable ? (
                      <span className="text-success">Ready</span>
                    ) : (
                      <span className="text-muted-foreground">{resource.fixableReason}</span>
                    )}
                  </Row>
                  <Row label="Last seen">{relativeTime(resource.lastSeenAt)}</Row>
                  <Row label="External ID">
                    <span className="font-mono text-xs">{resource.externalId}</span>
                  </Row>
                </dl>
              </Panel>
              <div className="grid content-start gap-6">
                <Panel
                  title="Exclusion"
                  description="Excluded applications are checked and listed, but never notified about or fixed."
                >
                  <div className="grid gap-2">
                    <Toggle
                      label={resource.excluded ? 'Excluded' : 'Included'}
                      checked={resource.excluded}
                      onChange={(on) =>
                        on
                          ? setExcluding(true)
                          : updateResource({
                              id: resource.id,
                              excluded: false,
                              excludeReason: null,
                            })
                      }
                    />
                    {resource.excluded && resource.excludeReason ? (
                      <p className="text-sm text-muted-foreground">{resource.excludeReason}</p>
                    ) : null}
                  </div>
                </Panel>
              </div>
            </div>

            <Panel
              title={`${findingRows.length} open finding${findingRows.length === 1 ? '' : 's'}`}
              flush
              actions={
                <>
                  {selection.rows.length > 0 ? (
                    <Button small onClick={() => setFixing(selection.rows)}>
                      {`Fix selected (${selection.rows.length})`}
                    </Button>
                  ) : null}
                  <Button
                    small
                    variant="primary"
                    disabled={fixable.length === 0}
                    onClick={() => setFixing(fixable)}
                  >
                    {`Fix all (${fixable.length})`}
                  </Button>
                </>
              }
            >
              <QueryBoundary query={open}>
                {findingRows.length === 0 ? (
                  <EmptyState>Nothing to fix here.</EmptyState>
                ) : (
                  <FlatFindings
                    findings={findingRows}
                    resourceById={resourceById}
                    selection={selection}
                    onFix={setFixing}
                  />
                )}
              </QueryBoundary>
            </Panel>

            <Panel title="Fix runs" flush>
              {resourceRuns.length === 0 ? (
                <EmptyState>No fix runs for this application yet.</EmptyState>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-5">Status</TableHead>
                      <TableHead>Findings</TableHead>
                      <TableHead>Tokens</TableHead>
                      <TableHead>Started</TableHead>
                      <TableHead className="pr-5">PR</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {resourceRuns.map((run) => (
                      <TableRow key={run.id}>
                        <TableCell className="pl-5">
                          <Link
                            to={`/runs/${run.id}`}
                            className="inline-flex items-center gap-2 font-medium hover:underline"
                          >
                            <StatusDot tone={RUN_STATUS_META[run.status].tone} />
                            {RUN_STATUS_META[run.status].label}
                          </Link>
                        </TableCell>
                        <TableCell className="tabular-nums">{run.findingIds.length}</TableCell>
                        <TableCell className="text-muted-foreground tabular-nums">
                          {formatCompact(run.usage.inputTokens + run.usage.outputTokens)}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {relativeTime(run.createdAt)}
                        </TableCell>
                        <TableCell className="pr-5">
                          {run.prUrl ? (
                            <a
                              href={run.prUrl}
                              target="_blank"
                              rel="noreferrer noopener"
                              className={`${linkClass} inline-flex items-center gap-1`}
                            >
                              #{run.prNumber} <ExternalLink className="size-3" />
                            </a>
                          ) : (
                            <span className="text-muted-foreground">–</span>
                          )}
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
      {excluding && resource ? (
        <ExcludeDialog resource={resource} onClose={() => setExcluding(false)} />
      ) : null}
      {fixing ? (
        <FixDialog
          findings={fixing}
          onClose={() => {
            setFixing(null);
            selection.clear();
          }}
        />
      ) : null}
    </>
  );
}

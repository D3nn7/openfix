import {
  FINDING_KINDS,
  FINDING_STATUSES,
  SEVERITIES,
  type Finding,
  type FindingKind,
  type FindingStatus,
  type Severity,
} from '@openfix/shared';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFindingActions, useFindings, useResources, useRunActions } from '../api/hooks';
import { relativeTime } from '../lib/format';
import {
  Button,
  Dialog,
  EmptyState,
  Field,
  PageHead,
  Panel,
  QueryBoundary,
  Select,
  SeverityBadge,
  Textarea,
} from '../ui';

const KIND_LABEL: Record<FindingKind, string> = {
  deployment_failed: 'deployment',
  resource_unhealthy: 'health',
  vulnerability: 'vulnerability',
};

function FixDialog({ findings, onClose }: { findings: Finding[]; onClose: () => void }) {
  const { create } = useRunActions();
  const navigate = useNavigate();
  const [instructions, setInstructions] = useState('');
  const resourceName = findings[0]?.resourceName ?? '';

  return (
    <Dialog title="Start a fix run" onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(
            {
              findingIds: findings.map((finding) => finding.id),
              ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
            },
            { onSuccess: (run) => navigate(`/runs/${run.id}`) },
          );
        }}
      >
        <p className="text-sm">
          <span className="text-muted-foreground">Application:</span> {resourceName}
        </p>
        <ul className="grid gap-2 text-sm">
          {findings.map((finding) => (
            <li key={finding.id} className="flex items-center gap-2">
              <SeverityBadge severity={finding.severity} /> {finding.title}
            </li>
          ))}
        </ul>
        <Field
          label="Extra instructions (optional)"
          hint="Added to the task. The general system prompt is managed in Settings."
        >
          <Textarea
            value={instructions}
            maxLength={4000}
            rows={4}
            onChange={(event) => setInstructions(event.target.value)}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={create.isPending}>
            Start fix
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function FindingsPage() {
  const [status, setStatus] = useState<FindingStatus | ''>('open');
  const [severity, setSeverity] = useState<Severity | ''>('');
  const [kind, setKind] = useState<FindingKind | ''>('');
  const [selected, setSelected] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [fixing, setFixing] = useState<Finding[] | null>(null);

  const findings = useFindings({
    ...(status ? { status } : {}),
    ...(severity ? { severity } : {}),
    ...(kind ? { kind } : {}),
  });
  const resources = useResources();
  const { ignore, reopen } = useFindingActions();

  const resourceById = useMemo(
    () => new Map((resources.data ?? []).map((resource) => [resource.id, resource])),
    [resources.data],
  );
  const rows = findings.data ?? [];
  const selectedRows = rows.filter((finding) => selected.includes(finding.id));
  const lockedResource = selectedRows[0]?.resourceId ?? null;

  return (
    <>
      <PageHead
        title="Findings"
        sub="Problems reported by your sources. A fix run covers findings of one application."
        actions={
          <Button
            variant="primary"
            disabled={selectedRows.length === 0}
            onClick={() => setFixing(selectedRows)}
          >
            {`Fix selected (${selectedRows.length})`}
          </Button>
        }
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Status">
          <Select
            value={status}
            onChange={(event) => setStatus(event.target.value as FindingStatus | '')}
          >
            <option value="">all</option>
            {FINDING_STATUSES.map((entry) => (
              <option key={entry}>{entry}</option>
            ))}
          </Select>
        </Field>
        <Field label="Severity">
          <Select
            value={severity}
            onChange={(event) => setSeverity(event.target.value as Severity | '')}
          >
            <option value="">all</option>
            {[...SEVERITIES].reverse().map((entry) => (
              <option key={entry}>{entry}</option>
            ))}
          </Select>
        </Field>
        <Field label="Kind">
          <Select
            value={kind}
            onChange={(event) => setKind(event.target.value as FindingKind | '')}
          >
            <option value="">all</option>
            {FINDING_KINDS.map((entry) => (
              <option key={entry} value={entry}>
                {KIND_LABEL[entry]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Panel title={`${rows.length} finding${rows.length === 1 ? '' : 's'}`} flush>
        <QueryBoundary query={findings}>
          {rows.length === 0 ? (
            <EmptyState>Nothing here. Adjust the filters or wait for the next check.</EmptyState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-10 pl-5" />
                  <TableHead>Severity</TableHead>
                  <TableHead>Finding</TableHead>
                  <TableHead>Application</TableHead>
                  <TableHead>Seen</TableHead>
                  <TableHead className="pr-5" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((finding) => {
                  const resource = resourceById.get(finding.resourceId);
                  const fixable = finding.status === 'open' && (resource?.fixable ?? false);
                  const blocked = lockedResource !== null && lockedResource !== finding.resourceId;
                  const open = expanded === finding.id;
                  return (
                    <Fragment key={finding.id}>
                      <TableRow>
                        <TableCell className="pl-5">
                          <Checkbox
                            aria-label={`Select ${finding.title}`}
                            checked={selected.includes(finding.id)}
                            disabled={!fixable || blocked}
                            onCheckedChange={(on) =>
                              setSelected((current) =>
                                on === true
                                  ? [...current, finding.id]
                                  : current.filter((id) => id !== finding.id),
                              )
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <SeverityBadge severity={finding.severity} />
                        </TableCell>
                        <TableCell className="max-w-md whitespace-normal">
                          <button
                            type="button"
                            className="inline-flex items-start gap-1 text-left font-medium hover:underline"
                            aria-expanded={open}
                            onClick={() => setExpanded(open ? null : finding.id)}
                          >
                            {open ? (
                              <ChevronDown className="mt-0.5 size-4 shrink-0" />
                            ) : (
                              <ChevronRight className="mt-0.5 size-4 shrink-0" />
                            )}
                            {finding.title}
                          </button>
                          <div className="pl-5 text-xs text-muted-foreground">
                            {KIND_LABEL[finding.kind]} · {finding.sourceName}
                            {finding.status !== 'open' ? ` · ${finding.status}` : ''}
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          {finding.resourceName}
                          {resource && !resource.fixable && finding.status === 'open' ? (
                            <div className="text-xs text-muted-foreground">
                              {resource.fixableReason}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {relativeTime(finding.lastSeenAt)}
                        </TableCell>
                        <TableCell className="pr-5 text-right">
                          {finding.activeRunId ? (
                            <Link
                              to={`/runs/${finding.activeRunId}`}
                              className="text-primary underline-offset-4 hover:underline"
                            >
                              View run
                            </Link>
                          ) : (
                            <span className="inline-flex gap-2">
                              <Button
                                small
                                disabled={!fixable}
                                title={
                                  fixable ? undefined : (resource?.fixableReason ?? 'Not fixable')
                                }
                                onClick={() => setFixing([finding])}
                              >
                                Fix
                              </Button>
                              {finding.status === 'open' ? (
                                <Button
                                  small
                                  variant="ghost"
                                  onClick={() => ignore.mutate(finding.id)}
                                >
                                  Ignore
                                </Button>
                              ) : finding.status === 'ignored' ? (
                                <Button
                                  small
                                  variant="ghost"
                                  onClick={() => reopen.mutate(finding.id)}
                                >
                                  Reopen
                                </Button>
                              ) : null}
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                      {open ? (
                        <TableRow className="bg-muted/40 hover:bg-muted/40">
                          <TableCell />
                          <TableCell colSpan={5} className="whitespace-normal">
                            <p className="text-sm text-muted-foreground">{finding.summary}</p>
                            <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-background p-3 font-mono text-xs text-muted-foreground">
                              {JSON.stringify(finding.details, null, 2)}
                            </pre>
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </QueryBoundary>
      </Panel>
      {fixing ? (
        <FixDialog
          findings={fixing}
          onClose={() => {
            setFixing(null);
            setSelected([]);
          }}
        />
      ) : null}
    </>
  );
}

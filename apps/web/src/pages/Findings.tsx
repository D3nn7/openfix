import {
  FINDING_KINDS,
  FINDING_STATUSES,
  SEVERITIES,
  type Finding,
  type FindingKind,
  type FindingStatus,
  type Severity,
} from '@openfix/shared';
import { Fragment, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useFindingActions, useFindings, useResources, useRunActions } from '../api/hooks';
import { relativeTime } from '../lib/format';
import {
  Box,
  Button,
  Dialog,
  EmptyState,
  Field,
  PageHead,
  QueryBoundary,
  Select,
  SeverityBadge,
  Textarea,
  Toggle,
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
        className="stack-sm"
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
        <p>
          <span className="dim">Application:</span> {resourceName}
        </p>
        <ul style={{ margin: 0, paddingLeft: '3ch' }}>
          {findings.map((finding) => (
            <li key={finding.id}>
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
        <div className="row">
          <Button type="submit" variant="primary" loading={create.isPending}>
            Start fix
          </Button>
          <Button onClick={onClose}>Cancel</Button>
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
      <div className="row">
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
      <Box title={`${rows.length} finding${rows.length === 1 ? '' : 's'}`}>
        <QueryBoundary query={findings}>
          {rows.length === 0 ? (
            <EmptyState>Nothing here. Adjust the filters or wait for the next check.</EmptyState>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th />
                    <th>Severity</th>
                    <th>Finding</th>
                    <th>Application</th>
                    <th>Seen</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((finding) => {
                    const resource = resourceById.get(finding.resourceId);
                    const fixable = finding.status === 'open' && (resource?.fixable ?? false);
                    const blocked =
                      lockedResource !== null && lockedResource !== finding.resourceId;
                    const open = expanded === finding.id;
                    return (
                      <Fragment key={finding.id}>
                        <tr>
                          <td>
                            <Toggle
                              aria-label={`Select ${finding.title}`}
                              checked={selected.includes(finding.id)}
                              disabled={!fixable || blocked}
                              onChange={(on) =>
                                setSelected((current) =>
                                  on
                                    ? [...current, finding.id]
                                    : current.filter((id) => id !== finding.id),
                                )
                              }
                            />
                          </td>
                          <td>
                            <SeverityBadge severity={finding.severity} />
                          </td>
                          <td>
                            <button
                              className="linkish"
                              style={{ color: 'inherit' }}
                              aria-expanded={open}
                              onClick={() => setExpanded(open ? null : finding.id)}
                            >
                              {open ? '▾' : '▸'} {finding.title}
                            </button>
                            <div className="cell-sub">
                              {KIND_LABEL[finding.kind]} · {finding.sourceName}
                              {finding.status !== 'open' ? ` · ${finding.status}` : ''}
                            </div>
                          </td>
                          <td>
                            {finding.resourceName}
                            {resource && !resource.fixable && finding.status === 'open' ? (
                              <div className="cell-sub">{resource.fixableReason}</div>
                            ) : null}
                          </td>
                          <td className="faint nowrap">{relativeTime(finding.lastSeenAt)}</td>
                          <td className="nowrap">
                            {finding.activeRunId ? (
                              <Link to={`/runs/${finding.activeRunId}`}>run ▸</Link>
                            ) : (
                              <>
                                <Button
                                  small
                                  disabled={!fixable}
                                  title={
                                    fixable ? undefined : (resource?.fixableReason ?? 'Not fixable')
                                  }
                                  onClick={() => setFixing([finding])}
                                >
                                  Fix
                                </Button>{' '}
                                {finding.status === 'open' ? (
                                  <Button small onClick={() => ignore.mutate(finding.id)}>
                                    Ignore
                                  </Button>
                                ) : finding.status === 'ignored' ? (
                                  <Button small onClick={() => reopen.mutate(finding.id)}>
                                    Reopen
                                  </Button>
                                ) : null}
                              </>
                            )}
                          </td>
                        </tr>
                        {open ? (
                          <tr>
                            <td />
                            <td colSpan={5}>
                              <p className="dim">{finding.summary}</p>
                              <pre className="faint">
                                {JSON.stringify(finding.details, null, 2)}
                              </pre>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </QueryBoundary>
      </Box>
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

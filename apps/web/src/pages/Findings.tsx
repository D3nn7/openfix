import {
  FINDING_KINDS,
  FINDING_STATUSES,
  SEVERITIES,
  type Finding,
  type FindingKind,
  type FindingStatus,
  type Severity,
} from '@openfix/shared';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useFindings, useResources } from '../api/hooks';
import { FixDialog } from '../forms/FixDialog';
import { KIND_LABEL } from '../lib/finding';
import { Button, EmptyState, Field, PageHead, QueryBoundary, Select, Tabs } from '../ui';
import { GroupedFindings } from './findings/FindingList';
import { useFindingSelection } from './findings/useFindingSelection';

const STATUS_LABEL: Record<FindingStatus, string> = {
  open: 'Open',
  ignored: 'Ignored',
  resolved: 'Resolved',
};

function isStatus(value: string | null): value is FindingStatus {
  return FINDING_STATUSES.some((entry) => entry === value);
}

export function FindingsPage() {
  const [params, setParams] = useSearchParams();
  const status: FindingStatus = isStatus(params.get('status'))
    ? (params.get('status') as FindingStatus)
    : 'open';
  const resourceId = params.get('resource') ?? '';
  const severity = (params.get('severity') ?? '') as Severity | '';
  const kind = (params.get('kind') ?? '') as FindingKind | '';
  const [fixing, setFixing] = useState<Finding[] | null>(null);

  const setFilter = (key: string, value: string): void => {
    const next = new URLSearchParams(params);
    if (value === '' || (key === 'status' && value === 'open')) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  const findings = useFindings({
    status,
    ...(resourceId ? { resourceId } : {}),
    ...(severity ? { severity } : {}),
    ...(kind ? { kind } : {}),
  });
  const resources = useResources();
  const resourceById = useMemo(
    () => new Map((resources.data ?? []).map((resource) => [resource.id, resource])),
    [resources.data],
  );
  const rows = useMemo(() => findings.data ?? [], [findings.data]);
  const selection = useFindingSelection(rows, resourceById);
  const filtered = resourceId !== '' || severity !== '' || kind !== '';
  const fixable = status === 'open' ? rows.filter(selection.isFixable) : [];
  const applications = [...(resources.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <PageHead
        title="Findings"
        sub="Problems reported by your sources, grouped by application. Each application gets its own fix run and pull request."
        actions={
          <>
            {selection.rows.length > 0 ? (
              <Button onClick={() => setFixing(selection.rows)}>
                {`Fix selected (${selection.rows.length})`}
              </Button>
            ) : null}
            <Button
              variant="primary"
              disabled={fixable.length === 0}
              onClick={() => setFixing(fixable)}
            >
              {`Fix all (${fixable.length})`}
            </Button>
          </>
        }
      />
      <div className="grid gap-4">
        <Tabs
          label="Finding status"
          value={status}
          onChange={(id) => setFilter('status', id)}
          items={FINDING_STATUSES.map((entry) => ({ id: entry, label: STATUS_LABEL[entry] }))}
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Application">
            <Select
              value={resourceId}
              onChange={(event) => setFilter('resource', event.target.value)}
            >
              <option value="">All applications</option>
              {applications.map((resource) => (
                <option key={resource.id} value={resource.id}>
                  {resource.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Severity">
            <Select
              value={severity}
              onChange={(event) => setFilter('severity', event.target.value)}
            >
              <option value="">All severities</option>
              {[...SEVERITIES].reverse().map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Type">
            <Select value={kind} onChange={(event) => setFilter('kind', event.target.value)}>
              <option value="">All types</option>
              {FINDING_KINDS.map((entry) => (
                <option key={entry} value={entry}>
                  {KIND_LABEL[entry]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
      <QueryBoundary query={findings}>
        {rows.length === 0 ? (
          <EmptyState
            action={
              filtered ? (
                <Button
                  small
                  onClick={() => setParams(status === 'open' ? {} : { status }, { replace: true })}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          >
            {filtered
              ? 'No findings match these filters.'
              : `No ${STATUS_LABEL[status].toLowerCase()} findings. Nothing to do here.`}
          </EmptyState>
        ) : (
          <GroupedFindings
            findings={rows}
            resourceById={resourceById}
            selection={selection}
            onFix={setFixing}
          />
        )}
      </QueryBoundary>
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

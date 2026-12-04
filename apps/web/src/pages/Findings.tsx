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
import { Button, EmptyState, PageHead, QueryBoundary, Segmented, Select } from '../ui';
import { GroupedFindings } from './findings/FindingList';
import { useFindingSelection } from './findings/useFindingSelection';

const STATUS_LABEL: Record<FindingStatus, string> = {
  open: 'Open',
  ignored: 'Ignored',
  resolved: 'Resolved',
};

const ALL = 'all';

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
    if (value === '' || value === ALL || (key === 'status' && value === 'open')) next.delete(key);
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
  const applications = [...(resources.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const fixable = status === 'open' ? rows.filter(selection.isFixable) : [];
  const fixableApplications = new Set(fixable.map((finding) => finding.resourceId)).size;

  return (
    <>
      <PageHead
        title="Findings"
        actions={
          fixableApplications > 1 ? (
            <Button variant="primary" onClick={() => setFixing(fixable)}>
              {`Fix all ${fixable.length} in ${fixableApplications} applications`}
            </Button>
          ) : undefined
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Finding status"
          value={status}
          onChange={(id) => setFilter('status', id)}
          items={FINDING_STATUSES.map((entry) => ({ id: entry, label: STATUS_LABEL[entry] }))}
        />
        <div className="flex flex-1 flex-wrap items-center gap-2 sm:justify-end">
          <Select
            aria-label="Application"
            className="w-44"
            value={resourceId || ALL}
            onValueChange={(value) => setFilter('resource', value)}
            options={[
              { value: ALL, label: 'All applications' },
              ...applications.map((resource) => ({ value: resource.id, label: resource.name })),
            ]}
          />
          <Select
            aria-label="Severity"
            className="w-36"
            value={severity || ALL}
            onValueChange={(value) => setFilter('severity', value)}
            options={[
              { value: ALL, label: 'All severities' },
              ...[...SEVERITIES].reverse().map((entry) => ({
                value: entry,
                label: entry[0]?.toUpperCase() + entry.slice(1),
              })),
            ]}
          />
          <Select
            aria-label="Type"
            className="w-36"
            value={kind || ALL}
            onValueChange={(value) => setFilter('kind', value)}
            options={[
              { value: ALL, label: 'All types' },
              ...FINDING_KINDS.map((entry) => ({ value: entry, label: KIND_LABEL[entry] })),
            ]}
          />
          {filtered ? (
            <Button
              small
              variant="ghost"
              onClick={() => setParams(status === 'open' ? {} : { status }, { replace: true })}
            >
              Clear
            </Button>
          ) : null}
        </div>
      </div>
      <QueryBoundary query={findings}>
        {rows.length === 0 ? (
          <EmptyState>
            {filtered
              ? 'No findings match these filters.'
              : status === 'open'
                ? 'No open findings. Nothing to do here.'
                : `No ${STATUS_LABEL[status].toLowerCase()} findings.`}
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
      {selection.rows.length > 0 ? (
        <div className="sticky bottom-4 z-10 mx-auto flex w-full max-w-xl items-center gap-3 rounded-xl border bg-popover px-4 py-2.5 shadow-lg">
          <span className="flex-1 text-sm">
            <span className="font-medium tabular-nums">{selection.rows.length}</span> selected
          </span>
          <Button small variant="ghost" onClick={selection.clear}>
            Clear
          </Button>
          <Button small variant="primary" onClick={() => setFixing(selection.rows)}>
            Fix selected
          </Button>
        </div>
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

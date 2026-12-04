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
import { Checkbox } from '@/components/ui/checkbox';
import { useFindings, useResources } from '../api/hooks';
import { FixDialog } from '../forms/FixDialog';
import { KIND_LABEL, STATUS_LABEL, groupByResource } from '../lib/finding';
import { Button, EmptyState, PageHead, QueryBoundary, Segmented, Select } from '../ui';
import { BulkBar } from './findings/BulkBar';
import { GroupedFindings } from './findings/FindingList';
import { WaitingSection } from './findings/WaitingSection';
import { useFindingSelection } from './findings/useFindingSelection';

const ALL = 'all';
const WAITING = 'waiting';

function isStatus(value: string | null): value is FindingStatus {
  return FINDING_STATUSES.some((entry) => entry === value);
}

const inListOrder = (findings: Finding[]): Finding[] =>
  [...groupByResource(findings).values()].flat();

export function FindingsPage() {
  const [params, setParams] = useSearchParams();
  const status: FindingStatus = isStatus(params.get('status'))
    ? (params.get('status') as FindingStatus)
    : 'open';
  const resourceId = params.get('resource') ?? '';
  const severity = (params.get('severity') ?? '') as Severity | '';
  const kind = (params.get('kind') ?? '') as FindingKind | '';
  const [fixing, setFixing] = useState<Finding[] | null>(null);
  // null: not chosen yet, the section opens by itself when nothing else needs attention.
  const [waitingOpen, setWaitingOpen] = useState<boolean | null>(null);

  const filters = {
    ...(resourceId ? { resourceId } : {}),
    ...(severity ? { severity } : {}),
    ...(kind ? { kind } : {}),
  };
  // "Open" lists what needs a fix; vulnerabilities without an upstream fix get their own section.
  const findings = useFindings(
    status === 'open' ? { status, awaitingFix: false, ...filters } : { status, ...filters },
  );
  const waiting = useFindings(
    { status: 'open', awaitingFix: true, ...filters },
    { enabled: status === 'open' },
  );
  const resources = useResources();
  const resourceById = useMemo(
    () => new Map((resources.data ?? []).map((resource) => [resource.id, resource])),
    [resources.data],
  );
  const rows = useMemo(() => findings.data ?? [], [findings.data]);
  const waitingRows = useMemo(
    () => (status === 'open' ? (waiting.data ?? []) : []),
    [status, waiting.data],
  );
  const ordered = useMemo(
    () => [...inListOrder(rows), ...inListOrder(waitingRows)],
    [rows, waitingRows],
  );
  const selection = useFindingSelection(ordered, resourceById);

  const setFilter = (key: string, value: string): void => {
    const next = new URLSearchParams(params);
    if (value === '' || value === ALL || (key === 'status' && value === 'open')) next.delete(key);
    else next.set(key, value);
    if (key !== 'status') next.delete('section');
    setParams(next, { replace: true });
    selection.clear();
  };

  const filtered = resourceId !== '' || severity !== '' || kind !== '';
  const applications = [...(resources.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const fixable = status === 'open' ? rows.filter(selection.isFixable) : [];
  const fixableApplications = new Set(fixable.map((finding) => finding.resourceId)).size;
  const selectable = rows.filter(selection.isSelectable);
  const selectedHere = selectable.filter(selection.isSelected).length;
  const showWaiting = waitingRows.length > 0;
  const waitingIsOpen =
    waitingOpen ?? (params.get('section') === WAITING || (rows.length === 0 && showWaiting));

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
              onClick={() => {
                setParams(status === 'open' ? {} : { status }, { replace: true });
                selection.clear();
              }}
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
                ? showWaiting
                  ? 'Nothing needs fixing right now.'
                  : 'No open findings. Nothing to do here.'
                : `No ${STATUS_LABEL[status].toLowerCase()} findings.`}
          </EmptyState>
        ) : (
          <>
            {selectable.length > 0 ? (
              <div className="flex items-center gap-3 px-1">
                <Checkbox
                  aria-label="Select all findings in the list"
                  checked={
                    selectedHere === 0
                      ? false
                      : selectedHere === selectable.length
                        ? true
                        : 'indeterminate'
                  }
                  onCheckedChange={(on) => selection.toggleMany(selectable, on === true)}
                />
                <p className="text-sm text-muted-foreground">
                  {selectedHere > 0
                    ? `${selectedHere} of ${selectable.length} selected`
                    : `${rows.length} ${rows.length === 1 ? 'finding' : 'findings'}`}
                  <span className="hidden sm:inline"> · shift-click selects a range</span>
                </p>
              </div>
            ) : null}
            <GroupedFindings
              findings={rows}
              resourceById={resourceById}
              selection={selection}
              onFix={setFixing}
            />
          </>
        )}
      </QueryBoundary>
      {showWaiting ? (
        <WaitingSection
          count={waitingRows.length}
          open={waitingIsOpen}
          onOpenChange={setWaitingOpen}
        >
          <GroupedFindings
            findings={waitingRows}
            resourceById={resourceById}
            selection={selection}
            onFix={setFixing}
          />
        </WaitingSection>
      ) : null}
      {selection.rows.length > 0 ? (
        <BulkBar
          selected={selection.rows}
          fixable={selection.rows.filter(selection.isFixable)}
          onFix={setFixing}
          onClear={selection.clear}
        />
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

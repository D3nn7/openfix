import { isRunActive, type Finding, type Resource } from '@openfix/shared';
import { useCallback, useMemo, useState } from 'react';
import { useRuns } from '../../api/hooks';

export interface FindingSelection {
  rows: Finding[];
  isSelected: (finding: Finding) => boolean;
  isFixable: (finding: Finding) => boolean;
  isBusy: (finding: Finding) => boolean;
  toggle: (finding: Finding, on: boolean) => void;
  clear: () => void;
}

export function useFindingSelection(
  findings: Finding[],
  resourceById: Map<string, Resource>,
): FindingSelection {
  const [selected, setSelected] = useState<string[]>([]);
  const runs = useRuns();
  // The API allows one open run per application (running or waiting for approval).
  const busyResources = useMemo(
    () =>
      new Set(
        (runs.data ?? [])
          .filter(
            (run) =>
              isRunActive(run.status) ||
              run.status === 'awaiting_approval' ||
              run.status === 'waiting',
          )
          .map((run) => run.resourceId),
      ),
    [runs.data],
  );

  const rows = useMemo(
    () => findings.filter((finding) => selected.includes(finding.id)),
    [findings, selected],
  );

  const isFixable = useCallback(
    (finding: Finding) =>
      finding.status === 'open' &&
      finding.activeRunId === null &&
      !busyResources.has(finding.resourceId) &&
      (resourceById.get(finding.resourceId)?.fixable ?? false),
    [resourceById, busyResources],
  );
  const isBusy = useCallback(
    (finding: Finding) => finding.status === 'open' && busyResources.has(finding.resourceId),
    [busyResources],
  );

  const toggle = useCallback((finding: Finding, on: boolean) => {
    setSelected((current) =>
      on ? [...current, finding.id] : current.filter((id) => id !== finding.id),
    );
  }, []);

  return {
    rows,
    isSelected: (finding) => selected.includes(finding.id),
    isFixable,
    isBusy,
    toggle,
    clear: () => setSelected([]),
  };
}

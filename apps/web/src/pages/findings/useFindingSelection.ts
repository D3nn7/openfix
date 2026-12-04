import { isRunActive, type Finding, type Resource } from '@openfix/shared';
import { useCallback, useMemo, useState } from 'react';
import { useRuns } from '../../api/hooks';

export interface FindingSelection {
  rows: Finding[];
  isSelected: (finding: Finding) => boolean;
  isFixable: (finding: Finding) => boolean;
  /** Plain-language reason why a finding cannot be fixed right now, or null. */
  blockedReason: (finding: Finding) => string | null;
  /** The run that currently holds the application, if any. */
  busyRunId: (resourceId: string) => string | null;
  toggle: (finding: Finding, on: boolean) => void;
  toggleMany: (findings: Finding[], on: boolean) => void;
  clear: () => void;
}

export function useFindingSelection(
  findings: Finding[],
  resourceById: Map<string, Resource>,
): FindingSelection {
  const [selected, setSelected] = useState<string[]>([]);
  const runs = useRuns();
  // The API allows one open run per application (running or waiting for a person).
  const busyRuns = useMemo(() => {
    const byResource = new Map<string, string>();
    for (const run of runs.data ?? []) {
      const open =
        isRunActive(run.status) || run.status === 'awaiting_approval' || run.status === 'waiting';
      if (open && !byResource.has(run.resourceId)) byResource.set(run.resourceId, run.id);
    }
    return byResource;
  }, [runs.data]);

  const rows = useMemo(
    () => findings.filter((finding) => selected.includes(finding.id)),
    [findings, selected],
  );

  const blockedReason = useCallback(
    (finding: Finding): string | null => {
      if (finding.status !== 'open') return null;
      if (finding.activeRunId !== null || busyRuns.has(finding.resourceId))
        return 'A fix run is in progress';
      const resource = resourceById.get(finding.resourceId);
      if (!resource) return 'The application is unknown';
      if (resource.excluded) return 'Fixes are turned off for this application';
      return resource.fixable ? null : (resource.fixableReason ?? 'Cannot be fixed');
    },
    [resourceById, busyRuns],
  );
  const isFixable = useCallback(
    (finding: Finding) => finding.status === 'open' && blockedReason(finding) === null,
    [blockedReason],
  );

  const toggleMany = useCallback((list: Finding[], on: boolean) => {
    const ids = new Set(list.map((finding) => finding.id));
    setSelected((current) => [
      ...current.filter((id) => !ids.has(id)),
      ...(on ? list.map((finding) => finding.id) : []),
    ]);
  }, []);

  return {
    rows,
    isSelected: (finding) => selected.includes(finding.id),
    isFixable,
    blockedReason,
    busyRunId: (resourceId) => busyRuns.get(resourceId) ?? null,
    toggle: (finding, on) => toggleMany([finding], on),
    toggleMany,
    clear: () => setSelected([]),
  };
}

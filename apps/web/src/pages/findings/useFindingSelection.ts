import { isRunActive, type Finding, type Resource } from '@openfix/shared';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useRuns } from '../../api/hooks';
import { canSelect } from '../../lib/finding';
import { notFixableReason } from '../../lib/fixability';

export interface FindingSelection {
  /** Selected findings, in list order. Findings that left the list drop out by themselves. */
  rows: Finding[];
  isSelected: (finding: Finding) => boolean;
  isSelectable: (finding: Finding) => boolean;
  isFixable: (finding: Finding) => boolean;
  /** Plain-language reason why a finding cannot be fixed right now, or null. */
  blockedReason: (finding: Finding) => string | null;
  /** The run that currently holds the application, if any. */
  busyRunId: (resourceId: string) => string | null;
  /** `range` (shift-click) extends from the last toggled finding to this one. */
  toggle: (finding: Finding, on: boolean, range?: boolean) => void;
  toggleMany: (findings: Finding[], on: boolean) => void;
  clear: () => void;
}

/**
 * Selection over the findings currently listed, in the order they are shown (`ordered`).
 * Every open, muted or ignored finding can be selected; what can be done with the selection is
 * decided per action.
 */
export function useFindingSelection(
  ordered: Finding[],
  resourceById: Map<string, Resource>,
): FindingSelection {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | null>(null);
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
    () => ordered.filter((finding) => selected.has(finding.id)),
    [ordered, selected],
  );

  const blockedReason = useCallback(
    (finding: Finding): string | null => {
      if (finding.status !== 'open') return null;
      const notFixable = notFixableReason(finding);
      if (notFixable) return notFixable;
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
    const ids = list.filter(canSelect).map((finding) => finding.id);
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const toggle = useCallback(
    (finding: Finding, on: boolean, range = false) => {
      const from = anchor.current ? ordered.findIndex((entry) => entry.id === anchor.current) : -1;
      const to = ordered.findIndex((entry) => entry.id === finding.id);
      if (range && from >= 0 && to >= 0) {
        toggleMany(ordered.slice(Math.min(from, to), Math.max(from, to) + 1), on);
      } else {
        toggleMany([finding], on);
      }
      anchor.current = finding.id;
    },
    [ordered, toggleMany],
  );

  return {
    rows,
    isSelected: (finding) => selected.has(finding.id),
    isSelectable: canSelect,
    isFixable,
    blockedReason,
    busyRunId: (resourceId) => busyRuns.get(resourceId) ?? null,
    toggle,
    toggleMany,
    clear: () => {
      anchor.current = null;
      setSelected(new Set());
    },
  };
}

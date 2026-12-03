import type { Finding, Resource } from '@openfix/shared';
import { useCallback, useMemo, useState } from 'react';

export interface FindingSelection {
  rows: Finding[];
  isSelected: (finding: Finding) => boolean;
  isFixable: (finding: Finding) => boolean;
  isBlocked: (finding: Finding) => boolean;
  toggle: (finding: Finding, on: boolean) => void;
  toggleGroup: (findings: Finding[], on: boolean) => void;
  clear: () => void;
}

export function useFindingSelection(
  findings: Finding[],
  resourceById: Map<string, Resource>,
): FindingSelection {
  const [selected, setSelected] = useState<string[]>([]);

  const rows = useMemo(
    () => findings.filter((finding) => selected.includes(finding.id)),
    [findings, selected],
  );
  const lockedResource = rows[0]?.resourceId ?? null;

  const isFixable = useCallback(
    (finding: Finding) =>
      finding.status === 'open' &&
      finding.activeRunId === null &&
      (resourceById.get(finding.resourceId)?.fixable ?? false),
    [resourceById],
  );
  const isBlocked = useCallback(
    (finding: Finding) => lockedResource !== null && lockedResource !== finding.resourceId,
    [lockedResource],
  );

  const toggle = useCallback((finding: Finding, on: boolean) => {
    setSelected((current) =>
      on ? [...current, finding.id] : current.filter((id) => id !== finding.id),
    );
  }, []);

  const toggleGroup = useCallback(
    (group: Finding[], on: boolean) => {
      const ids = group.filter(isFixable).map((finding) => finding.id);
      setSelected((current) =>
        on ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id)),
      );
    },
    [isFixable],
  );

  return {
    rows,
    isSelected: (finding) => selected.includes(finding.id),
    isFixable,
    isBlocked,
    toggle,
    toggleGroup,
    clear: () => setSelected([]),
  };
}

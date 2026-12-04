import type { Finding, Resource } from '@openfix/shared';
import { Link } from 'react-router-dom';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { countBySeverity } from '../../lib/resource';
import { Button, SeverityCounts, linkClass } from '../../ui';
import { FindingRow } from './FindingRow';
import type { FindingSelection } from './useFindingSelection';

interface FindingListProps {
  findings: Finding[];
  resourceById: Map<string, Resource>;
  selection: FindingSelection;
  onFix: (findings: Finding[]) => void;
}

function GroupHeader({
  name,
  resource,
  group,
  selection,
  onFix,
}: {
  name: string;
  resource: Resource | undefined;
  group: Finding[];
  selection: FindingSelection;
  onFix: (findings: Finding[]) => void;
}) {
  const fixable = group.filter(selection.isFixable);
  const selected = fixable.filter(selection.isSelected);
  const blocked = group.map(selection.blockedReason).find((reason) => reason !== null) ?? null;
  const busyRun = resource ? selection.busyRunId(resource.id) : null;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3">
      {fixable.length > 1 ? (
        <Checkbox
          aria-label={`Select all fixable findings of ${name}`}
          checked={
            selected.length === 0
              ? false
              : selected.length === fixable.length
                ? true
                : 'indeterminate'
          }
          onCheckedChange={(on) => selection.toggleMany(fixable, on === true)}
        />
      ) : null}
      <div className="min-w-40 flex-1">
        <h2 className="truncate text-sm font-semibold">{name}</h2>
        <p className="truncate text-xs text-muted-foreground">
          {resource?.repoFullName ?? 'No repository linked'}
        </p>
      </div>
      <SeverityCounts counts={countBySeverity(group)} />
      {fixable.length > 0 ? (
        <Button small variant="primary" onClick={() => onFix(fixable)}>
          {`Fix ${fixable.length}`}
        </Button>
      ) : blocked ? (
        <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
          {blocked}
          {busyRun ? (
            <Link to={`/runs/${busyRun}`} className={linkClass}>
              View run
            </Link>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

export function GroupedFindings({ findings, resourceById, selection, onFix }: FindingListProps) {
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) {
    groups.set(finding.resourceId, [...(groups.get(finding.resourceId) ?? []), finding]);
  }

  return (
    <div className="grid grid-cols-1 gap-4">
      {[...groups.entries()].map(([resourceId, group]) => (
        <Card key={resourceId} className="gap-0 overflow-hidden py-0 shadow-xs">
          <GroupHeader
            name={group[0]?.resourceName ?? 'Unknown application'}
            resource={resourceById.get(resourceId)}
            group={group}
            selection={selection}
            onFix={onFix}
          />
          <ul>
            {group.map((finding) => (
              <FindingRow key={finding.id} finding={finding} selection={selection} onFix={onFix} />
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}

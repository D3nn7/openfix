import type { Finding, Resource } from '@openfix/shared';
import { Link } from 'react-router-dom';
import { Checkbox } from '@/components/ui/checkbox';
import { Panel, linkClass } from '../../ui';
import { FindingRow } from './FindingRow';
import type { FindingSelection } from './useFindingSelection';

interface FindingListProps {
  findings: Finding[];
  resourceById: Map<string, Resource>;
  selection: FindingSelection;
  onFix: (findings: Finding[]) => void;
}

export function GroupedFindings({ findings, resourceById, selection, onFix }: FindingListProps) {
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) {
    groups.set(finding.resourceId, [...(groups.get(finding.resourceId) ?? []), finding]);
  }

  return (
    <div className="grid grid-cols-1 gap-6">
      {[...groups.entries()].map(([resourceId, group]) => {
        const resource = resourceById.get(resourceId);
        const fixable = group.filter(selection.isFixable);
        const allSelected = fixable.length > 0 && fixable.every(selection.isSelected);
        const blocked = group.some(selection.isBlocked);
        return (
          <Panel
            key={resourceId}
            flush
            title={group[0]?.resourceName ?? 'Unknown application'}
            description={resource?.repoFullName ?? (resource ? 'No repository linked' : undefined)}
            actions={
              <>
                {fixable.length > 0 ? (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Checkbox
                      aria-label={`Select all fixable findings of ${group[0]?.resourceName ?? 'application'}`}
                      checked={allSelected}
                      disabled={blocked}
                      onCheckedChange={(on) => selection.toggleGroup(group, on === true)}
                    />
                    Select fixable
                  </label>
                ) : null}
                {resource ? (
                  <Link to={`/applications/${resource.id}`} className={`${linkClass} text-xs`}>
                    Open
                  </Link>
                ) : null}
              </>
            }
          >
            <ul>
              {group.map((finding) => (
                <FindingRow
                  key={finding.id}
                  finding={finding}
                  resource={resource}
                  selection={selection}
                  onFix={onFix}
                />
              ))}
            </ul>
          </Panel>
        );
      })}
    </div>
  );
}

export function FlatFindings({ findings, resourceById, selection, onFix }: FindingListProps) {
  return (
    <ul>
      {findings.map((finding) => (
        <FindingRow
          key={finding.id}
          finding={finding}
          resource={resourceById.get(finding.resourceId)}
          selection={selection}
          onFix={onFix}
        />
      ))}
    </ul>
  );
}

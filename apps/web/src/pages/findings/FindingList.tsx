import type { Finding, Resource } from '@openfix/shared';
import { Link } from 'react-router-dom';
import { Button, Panel, linkClass } from '../../ui';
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
        return (
          <Panel
            key={resourceId}
            flush
            title={group[0]?.resourceName ?? 'Unknown application'}
            description={resource?.repoFullName ?? (resource ? 'No repository linked' : undefined)}
            actions={
              <>
                {resource ? (
                  <Link to={`/applications/${resource.id}`} className={`${linkClass} text-xs`}>
                    Open
                  </Link>
                ) : null}
                {fixable.length > 0 ? (
                  <Button small onClick={() => onFix(fixable)}>
                    {`Fix all (${fixable.length})`}
                  </Button>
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

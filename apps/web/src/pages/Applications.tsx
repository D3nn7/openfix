import { useState } from 'react';
import { useResourceActions, useResources } from '../api/hooks';
import { relativeTime } from '../lib/format';
import {
  Box,
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHead,
  QueryBoundary,
  Toggle,
} from '../ui';
import type { Resource } from '@openfix/shared';

function ExcludeDialog({ resource, onClose }: { resource: Resource; onClose: () => void }) {
  const update = useResourceActions();
  const [reason, setReason] = useState(resource.excludeReason ?? '');
  return (
    <Dialog title={`Exclude ${resource.name}`} onClose={onClose}>
      <form
        className="stack-sm"
        onSubmit={(event) => {
          event.preventDefault();
          update.mutate(
            { id: resource.id, excluded: true, excludeReason: reason.trim() || null },
            { onSuccess: onClose },
          );
        }}
      >
        <p className="dim">
          Excluded applications are still checked and listed, but never notified about or fixed.
        </p>
        <Field label="Reason (optional)">
          <Input
            value={reason}
            maxLength={300}
            placeholder="e.g. third-party image"
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        <div className="row">
          <Button type="submit" variant="primary" loading={update.isPending}>
            Exclude
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ApplicationsPage() {
  const resources = useResources();
  const update = useResourceActions();
  const [filter, setFilter] = useState('');
  const [excluding, setExcluding] = useState<Resource | null>(null);

  const rows = (resources.data ?? []).filter((resource) =>
    `${resource.name} ${resource.repoFullName ?? ''}`.toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <>
      <PageHead
        title="Applications"
        sub="Everything your sources discovered. Exclude what OpenFix must not touch."
      />
      <Field label="Filter">
        <Input
          value={filter}
          placeholder="name or repository"
          onChange={(event) => setFilter(event.target.value)}
        />
      </Field>
      <Box title={`${rows.length} resource${rows.length === 1 ? '' : 's'}`}>
        <QueryBoundary query={resources}>
          {rows.length === 0 ? (
            <EmptyState>
              {(resources.data ?? []).length === 0
                ? 'Nothing discovered yet. Connect a source and run a check.'
                : 'No match.'}
            </EmptyState>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Repository</th>
                    <th>Status</th>
                    <th>Open</th>
                    <th>Fixing</th>
                    <th>Excluded</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((resource) => (
                    <tr key={resource.id}>
                      <td>
                        {resource.name}
                        <div className="cell-sub">
                          {resource.kind} · {resource.sourceName} · seen{' '}
                          {relativeTime(resource.lastSeenAt)}
                        </div>
                      </td>
                      <td>
                        {resource.repoFullName ?? <span className="faint">–</span>}
                        {resource.gitBranch ? (
                          <div className="cell-sub">{resource.gitBranch}</div>
                        ) : null}
                      </td>
                      <td className="dim">{resource.status}</td>
                      <td>{resource.openFindings}</td>
                      <td>
                        {resource.fixable ? (
                          <span className="ok">✓ ready</span>
                        ) : (
                          <span className="dim">{resource.fixableReason}</span>
                        )}
                      </td>
                      <td>
                        <Toggle
                          aria-label={`Exclude ${resource.name}`}
                          checked={resource.excluded}
                          onChange={(on) =>
                            on
                              ? setExcluding(resource)
                              : update.mutate({
                                  id: resource.id,
                                  excluded: false,
                                  excludeReason: null,
                                })
                          }
                          label={
                            resource.excluded && resource.excludeReason ? (
                              <span className="cell-sub">{resource.excludeReason}</span>
                            ) : null
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryBoundary>
      </Box>
      {excluding ? <ExcludeDialog resource={excluding} onClose={() => setExcluding(null)} /> : null}
    </>
  );
}

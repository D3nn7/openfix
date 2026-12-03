import { Check } from 'lucide-react';
import { useState } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useResourceActions, useResources } from '../api/hooks';
import { relativeTime } from '../lib/format';
import {
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHead,
  Panel,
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
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          update.mutate(
            { id: resource.id, excluded: true, excludeReason: reason.trim() || null },
            { onSuccess: onClose },
          );
        }}
      >
        <p className="text-sm text-muted-foreground">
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
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={update.isPending}>
            Exclude
          </Button>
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
      <div className="max-w-sm">
        <Field label="Filter">
          <Input
            value={filter}
            placeholder="name or repository"
            onChange={(event) => setFilter(event.target.value)}
          />
        </Field>
      </div>
      <Panel title={`${rows.length} resource${rows.length === 1 ? '' : 's'}`} flush>
        <QueryBoundary query={resources}>
          {rows.length === 0 ? (
            <EmptyState>
              {(resources.data ?? []).length === 0
                ? 'Nothing discovered yet. Connect a source and run a check.'
                : 'No match.'}
            </EmptyState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5">Name</TableHead>
                  <TableHead>Repository</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Open</TableHead>
                  <TableHead>Fixing</TableHead>
                  <TableHead className="pr-5">Excluded</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((resource) => (
                  <TableRow key={resource.id}>
                    <TableCell className="pl-5 whitespace-normal">
                      <span className="font-medium">{resource.name}</span>
                      <div className="text-xs text-muted-foreground">
                        {resource.kind} · {resource.sourceName} · seen{' '}
                        {relativeTime(resource.lastSeenAt)}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {resource.repoFullName ?? <span className="text-muted-foreground">–</span>}
                      {resource.gitBranch ? (
                        <div className="font-mono text-xs text-muted-foreground">
                          {resource.gitBranch}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{resource.status}</TableCell>
                    <TableCell className="tabular-nums">{resource.openFindings}</TableCell>
                    <TableCell className="whitespace-normal">
                      {resource.fixable ? (
                        <span className="inline-flex items-center gap-1 text-success">
                          <Check className="size-4" /> ready
                        </span>
                      ) : (
                        <span className="text-muted-foreground">{resource.fixableReason}</span>
                      )}
                    </TableCell>
                    <TableCell className="pr-5">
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
                            <span className="text-xs text-muted-foreground">
                              {resource.excludeReason}
                            </span>
                          ) : null
                        }
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </QueryBoundary>
      </Panel>
      {excluding ? <ExcludeDialog resource={excluding} onClose={() => setExcluding(null)} /> : null}
    </>
  );
}

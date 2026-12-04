import { isRunActive, type Run } from '@openfix/shared';
import { useRunDiff } from '../../api/hooks';
import { EmptyState, QueryBoundary } from '../../ui';
import { DiffView } from './DiffView';

export function ChangesView({ run }: { run: Run }) {
  const sandbox = run.sandbox.state === 'active';
  const diff = useRunDiff(run.id, {
    enabled: sandbox,
    refetchInterval: sandbox && run.status === 'running' ? 10_000 : false,
  });

  if (!sandbox) {
    return (
      <EmptyState>
        {run.prUrl
          ? 'The sandbox was removed. The pull request keeps the changes.'
          : 'The sandbox was removed, so there is nothing to show.'}
      </EmptyState>
    );
  }

  return (
    <QueryBoundary query={diff}>
      {diff.data && diff.data.files.length > 0 ? (
        <DiffView patch={diff.data.patch} />
      ) : (
        <EmptyState>
          {isRunActive(run.status)
            ? 'No changes yet. They appear as the worker edits files.'
            : 'No changes.'}
        </EmptyState>
      )}
    </QueryBoundary>
  );
}

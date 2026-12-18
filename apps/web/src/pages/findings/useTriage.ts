import type { BulkFindingAction, Finding } from '@openfix/shared';
import { useBulkFindings } from '../../api/hooks';
import { bulkMessage, canReopen, canTriage } from '../../lib/finding';
import { useToast } from '../../ui';

type Triage = { action: 'ignore' } | { action: 'reopen' } | { action: 'mute'; days: number };

/**
 * Ignore, mute or reopen findings, one or many. Only findings that can take the action are sent;
 * ignoring or muting open findings can be undone from the toast.
 *
 * The result is handled on the promise, not with per-call callbacks: the list refreshes right after
 * the request and the component that started it (the selection bar) unmounts by then.
 */
export function useTriage(onDone?: () => void) {
  const bulk = useBulkFindings();
  const toast = useToast();

  const run = (findings: Finding[], request: Triage): void => {
    const eligible = findings.filter(request.action === 'reopen' ? canReopen : canTriage);
    if (eligible.length === 0) return;
    const ids = eligible.map((finding) => finding.id);
    const body: BulkFindingAction = { ...request, ids };
    const undoable = request.action !== 'reopen' && eligible.every((f) => f.status === 'open');
    bulk
      .mutateAsync(body)
      .then((result) => {
        const undo: BulkFindingAction = { action: 'reopen', ids };
        toast.success(
          bulkMessage(body, result),
          undoable && result.updated > 0
            ? {
                label: 'Undo',
                onClick: () => {
                  bulk
                    .mutateAsync(undo)
                    .then((undone) => toast.success(bulkMessage(undo, undone)))
                    .catch(() => undefined);
                },
              }
            : undefined,
        );
        onDone?.();
      })
      // The failure is already reported by the global mutation error handler.
      .catch(() => undefined);
  };

  return { run, pending: bulk.isPending };
}

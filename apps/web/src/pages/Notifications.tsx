import { NOTIFICATION_EVENTS, type NotificationTarget } from '@openfix/shared';
import { useState } from 'react';
import { useNotificationLog, useTargetActions, useTargets } from '../api/hooks';
import { TargetForm } from '../forms/TargetForm';
import { relativeTime } from '../lib/format';
import {
  Box,
  Button,
  ConfirmButton,
  Dialog,
  EmptyState,
  PageHead,
  QueryBoundary,
  Toggle,
  useToast,
} from '../ui';

const EVENT_LABEL = new Map<string, string>(
  NOTIFICATION_EVENTS.map((event) => [event.id, event.label]),
);

function TargetRow({
  target,
  onEdit,
}: {
  target: NotificationTarget;
  onEdit: (target: NotificationTarget) => void;
}) {
  const { update, remove, test } = useTargetActions();
  const toast = useToast();
  return (
    <tr>
      <td className="nowrap">
        {target.name}
        <div className="cell-sub">{target.urlPreviews.join(', ')}</div>
      </td>
      <td className="dim">
        {target.events.length === NOTIFICATION_EVENTS.length
          ? 'all events'
          : target.events.map((event) => EVENT_LABEL.get(event) ?? event).join(', ')}
      </td>
      <td>
        <Toggle
          aria-label={`Enable ${target.name}`}
          checked={target.enabled}
          onChange={(enabled) => update.mutate({ id: target.id, patch: { enabled } })}
        />
      </td>
      <td className="nowrap">
        <Button
          small
          loading={test.isPending}
          onClick={() =>
            test.mutate(target.id, {
              onSuccess: (result) =>
                result.ok ? toast.success('Test message delivered') : toast.error(result.message),
            })
          }
        >
          Test
        </Button>{' '}
        <Button small onClick={() => onEdit(target)}>
          Edit
        </Button>{' '}
        <ConfirmButton small loading={remove.isPending} onConfirm={() => remove.mutate(target.id)}>
          Delete
        </ConfirmButton>
      </td>
    </tr>
  );
}

export function NotificationsPage() {
  const targets = useTargets();
  const log = useNotificationLog();
  const [editing, setEditing] = useState<NotificationTarget | 'new' | null>(null);

  return (
    <>
      <PageHead
        title="Notifications"
        sub="Delivered through Apprise. Every target picks the events it wants."
        actions={
          <Button variant="primary" onClick={() => setEditing('new')}>
            Add target
          </Button>
        }
      />
      <Box title="Targets">
        <QueryBoundary query={targets}>
          {(targets.data ?? []).length === 0 ? (
            <EmptyState>No target yet. Add one to get alerts about findings and fixes.</EmptyState>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Target</th>
                    <th>Events</th>
                    <th>Enabled</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {(targets.data ?? []).map((target) => (
                    <TargetRow key={target.id} target={target} onEdit={setEditing} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryBoundary>
      </Box>
      <Box title="Delivery log">
        <QueryBoundary query={log}>
          {(log.data ?? []).length === 0 ? (
            <EmptyState>Nothing sent yet.</EmptyState>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  {(log.data ?? []).slice(0, 50).map((entry) => (
                    <tr key={entry.id}>
                      <td className={entry.status === 'sent' ? 'ok' : 'error'}>
                        {entry.status === 'sent' ? '✓' : '✗'}
                      </td>
                      <td className="faint nowrap">{relativeTime(entry.createdAt)}</td>
                      <td className="nowrap">{entry.targetName}</td>
                      <td className="dim nowrap">{entry.event}</td>
                      <td>
                        {entry.title}
                        {entry.error ? <div className="cell-sub error">{entry.error}</div> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryBoundary>
      </Box>
      {editing ? (
        <Dialog
          title={editing === 'new' ? 'Add notification target' : `Edit ${editing.name}`}
          onClose={() => setEditing(null)}
        >
          <TargetForm
            {...(editing === 'new' ? {} : { initial: editing })}
            onDone={() => setEditing(null)}
            onCancel={() => setEditing(null)}
          />
        </Dialog>
      ) : null}
    </>
  );
}

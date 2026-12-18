import { NOTIFICATION_EVENTS, type NotificationTarget } from '@openfix/shared';
import { Check, X } from 'lucide-react';
import { useState } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useNotificationLog, useTargetActions, useTargets } from '../../api/hooks';
import { TargetForm } from '../../forms/TargetForm';
import { relativeTime } from '../../lib/format';
import {
  Button,
  ConfirmButton,
  Dialog,
  EmptyState,
  Panel,
  QueryBoundary,
  Toggle,
  useToast,
} from '../../ui';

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
    <TableRow>
      <TableCell className="pl-5 whitespace-normal">
        <span className="font-medium">{target.name}</span>
        <div className="text-xs text-muted-foreground">{target.urlPreviews.join(', ')}</div>
      </TableCell>
      <TableCell className="max-w-xs text-muted-foreground whitespace-normal">
        {target.events.length === NOTIFICATION_EVENTS.length
          ? 'all events'
          : target.events.map((event) => EVENT_LABEL.get(event) ?? event).join(', ')}
      </TableCell>
      <TableCell>
        <Toggle
          aria-label={`Enable ${target.name}`}
          checked={target.enabled}
          onChange={(enabled) => update.mutate({ id: target.id, patch: { enabled } })}
        />
      </TableCell>
      <TableCell className="pr-5 text-right">
        <span className="inline-flex gap-2">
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
          </Button>
          <Button small onClick={() => onEdit(target)}>
            Edit
          </Button>
          <ConfirmButton
            small
            loading={remove.isPending}
            title={`Delete ${target.name}?`}
            description="The target is removed. Past deliveries stay in the log."
            confirmLabel="Delete"
            onConfirm={() => remove.mutate(target.id)}
          >
            Delete
          </ConfirmButton>
        </span>
      </TableCell>
    </TableRow>
  );
}

export function NotificationsSection() {
  const targets = useTargets();
  const log = useNotificationLog();
  const [editing, setEditing] = useState<NotificationTarget | 'new' | null>(null);

  return (
    <>
      <Panel
        title="Targets"
        description="Delivered through Apprise. Every target picks the events it wants."
        flush
        actions={
          <Button small variant="primary" onClick={() => setEditing('new')}>
            Add target
          </Button>
        }
      >
        <QueryBoundary query={targets}>
          {(targets.data ?? []).length === 0 ? (
            <EmptyState>No target yet. Add one to get alerts about findings and fixes.</EmptyState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5">Target</TableHead>
                  <TableHead>Events</TableHead>
                  <TableHead>Enabled</TableHead>
                  <TableHead className="pr-5" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {(targets.data ?? []).map((target) => (
                  <TargetRow key={target.id} target={target} onEdit={setEditing} />
                ))}
              </TableBody>
            </Table>
          )}
        </QueryBoundary>
      </Panel>
      <Panel title="Delivery log" flush>
        <QueryBoundary query={log}>
          {(log.data ?? []).length === 0 ? (
            <EmptyState>Nothing sent yet.</EmptyState>
          ) : (
            <Table>
              <TableBody>
                {(log.data ?? []).slice(0, 50).map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="w-8 pl-5">
                      {entry.status === 'sent' ? (
                        <Check className="size-4 text-success" aria-label="Sent" />
                      ) : (
                        <X className="size-4 text-destructive" aria-label="Failed" />
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {relativeTime(entry.createdAt)}
                    </TableCell>
                    <TableCell>{entry.targetName}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {EVENT_LABEL.get(entry.event) ?? entry.event}
                    </TableCell>
                    <TableCell className="pr-5 whitespace-normal">
                      {entry.title}
                      {entry.error ? (
                        <div className="text-xs text-destructive">{entry.error}</div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </QueryBoundary>
      </Panel>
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

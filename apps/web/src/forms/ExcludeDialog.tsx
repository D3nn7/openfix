import type { Resource } from '@openfix/shared';
import { useState } from 'react';
import { useResourceActions } from '../api/hooks';
import { Button, Dialog, Field, Input } from '../ui';

export function ExcludeDialog({ resource, onClose }: { resource: Resource; onClose: () => void }) {
  const update = useResourceActions();
  const [reason, setReason] = useState(resource.excludeReason ?? '');
  return (
    <Dialog title={`Exclude ${resource.name}`} onClose={onClose}>
      <form
        className="grid grid-cols-1 gap-4"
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

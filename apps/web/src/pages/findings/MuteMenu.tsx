import { MAX_MUTE_DAYS, MUTE_DAY_PRESETS } from '@openfix/shared';
import { useState } from 'react';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { muteLabel } from '../../lib/finding';
import { Button, Dialog, Field, Input } from '../../ui';

/** Menu entries for "mute for …"; render them inside a dropdown or a sub menu. */
export function MuteItems({
  onMute,
  onCustom,
}: {
  onMute: (days: number) => void;
  onCustom: () => void;
}) {
  return (
    <>
      {MUTE_DAY_PRESETS.map((days) => (
        <DropdownMenuItem key={days} onSelect={() => onMute(days)}>
          {muteLabel(days)}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={onCustom}>Custom…</DropdownMenuItem>
    </>
  );
}

export function CustomMuteDialog({
  count,
  onMute,
  onClose,
}: {
  count: number;
  onMute: (days: number) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState('14');
  const days = Number(value);
  const valid = Number.isInteger(days) && days >= 1 && days <= MAX_MUTE_DAYS;
  return (
    <Dialog title={`Mute ${count === 1 ? '1 finding' : `${count} findings`}`} onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid) return;
          onMute(days);
          onClose();
        }}
      >
        <p className="text-sm text-muted-foreground">
          Muted findings are hidden and not counted. They come back as open when the time is up.
        </p>
        <Field
          label="Days"
          hint={`1 to ${MAX_MUTE_DAYS}`}
          error={valid ? undefined : `Enter a whole number from 1 to ${MAX_MUTE_DAYS}`}
        >
          <Input
            type="number"
            min={1}
            max={MAX_MUTE_DAYS}
            autoFocus
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!valid}>
            Mute
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

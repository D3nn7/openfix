import type { Finding } from '@openfix/shared';
import { BellOff, ChevronDown, EyeOff, RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import { Button as ShadButton } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { canReopen, canTriage } from '../../lib/finding';
import { Button } from '../../ui';
import { CustomMuteDialog, MuteItems } from './MuteMenu';
import { useTriage } from './useTriage';

interface BulkBarProps {
  selected: Finding[];
  fixable: Finding[];
  onFix: (findings: Finding[]) => void;
  onClear: () => void;
}

/** Actions for the selected findings; stays at the bottom of the screen while the list scrolls. */
export function BulkBar({ selected, fixable, onFix, onClear }: BulkBarProps) {
  const triage = useTriage(onClear);
  const [custom, setCustom] = useState(false);
  const triageable = selected.filter(canTriage);
  const reopenable = selected.filter(canReopen);

  return (
    <div
      role="region"
      aria-label="Selected findings"
      className="sticky bottom-4 z-10 mx-auto flex w-full max-w-2xl flex-wrap items-center gap-2 rounded-xl border bg-popover px-4 py-2.5 shadow-lg"
    >
      <span className="mr-auto text-sm" aria-live="polite">
        <span className="font-medium tabular-nums">{selected.length}</span> selected
      </span>
      {fixable.length > 0 ? (
        <Button small variant="primary" onClick={() => onFix(fixable)}>
          {`Fix ${fixable.length}`}
        </Button>
      ) : null}
      {triageable.length > 0 ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <ShadButton variant="outline" size="sm" disabled={triage.pending}>
                <BellOff /> Mute <ChevronDown />
              </ShadButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <MuteItems
                onMute={(days) => triage.run(selected, { action: 'mute', days })}
                onCustom={() => setCustom(true)}
              />
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            small
            loading={triage.pending}
            onClick={() => triage.run(selected, { action: 'ignore' })}
          >
            <EyeOff /> Ignore
          </Button>
        </>
      ) : null}
      {reopenable.length > 0 ? (
        <Button
          small
          loading={triage.pending}
          onClick={() => triage.run(selected, { action: 'reopen' })}
        >
          <RotateCcw /> Reopen
        </Button>
      ) : null}
      <Button small variant="ghost" aria-label="Clear selection" onClick={onClear}>
        <X /> Clear
      </Button>
      {custom ? (
        <CustomMuteDialog
          count={triageable.length}
          onMute={(days) => triage.run(selected, { action: 'mute', days })}
          onClose={() => setCustom(false)}
        />
      ) : null}
    </div>
  );
}

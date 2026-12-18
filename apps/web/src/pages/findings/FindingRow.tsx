import type { Finding } from '@openfix/shared';
import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button as ShadButton } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { KIND_LABEL, canReopen, canTriage, detailString } from '../../lib/finding';
import { isBlocked } from '../../lib/fixability';
import { formatShortDate, relativeTime } from '../../lib/format';
import { SeverityBadge } from '../../ui';
import { FindingDetails } from './FindingDetails';
import { CustomMuteDialog, MuteItems } from './MuteMenu';
import { useTriage } from './useTriage';
import type { FindingSelection } from './useFindingSelection';

interface FindingRowProps {
  finding: Finding;
  selection: FindingSelection;
  onFix: (findings: Finding[]) => void;
}

function metaLine(finding: Finding): string {
  const parts: string[] = [KIND_LABEL[finding.kind]];
  const pkg = detailString(finding.details, 'package');
  const installed = detailString(finding.details, 'installedVersion');
  const fixedIn = detailString(finding.details, 'fixedIn');
  if (pkg) parts.push(`${pkg}${installed ? ` ${installed}` : ''}${fixedIn ? ` → ${fixedIn}` : ''}`);
  if (isBlocked(finding)) parts.push("can't be fixed");
  else if (finding.awaitingFix) parts.push('no upstream fix yet');
  if (finding.status === 'muted' && finding.mutedUntil)
    parts.push(`muted until ${formatShortDate(finding.mutedUntil)}`);
  parts.push(`seen ${relativeTime(finding.lastSeenAt)}`);
  return parts.join(' · ');
}

export function FindingRow({ finding, selection, onFix }: FindingRowProps) {
  const [open, setOpen] = useState(false);
  const [muting, setMuting] = useState(false);
  const triage = useTriage();
  const fixable = selection.isFixable(finding);
  const shiftHeld = useRef(false);

  return (
    <li className={cn('border-b last:border-b-0', open && 'bg-muted/30')}>
      <div className="flex items-start gap-3 px-4 py-3">
        <div className="mt-0.5 grid size-5 shrink-0 place-items-center">
          {selection.isSelectable(finding) ? (
            <Checkbox
              aria-label={`Select ${finding.title}`}
              checked={selection.isSelected(finding)}
              onClick={(event) => {
                shiftHeld.current = event.shiftKey;
              }}
              onCheckedChange={(on) => selection.toggle(finding, on === true, shiftHeld.current)}
            />
          ) : null}
        </div>
        <div className="grid min-w-0 flex-1 gap-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <SeverityBadge severity={finding.severity} />
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              className="inline-flex min-w-0 items-center gap-1 rounded-sm text-left text-sm font-medium outline-none hover:text-link focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {open ? (
                <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 break-words">{finding.title}</span>
            </button>
          </div>
          <p className="pl-1 font-mono text-xs break-words text-muted-foreground">
            {metaLine(finding)}
          </p>
          {isBlocked(finding) && finding.fixability.reason ? (
            <p className="pl-1 text-xs break-words text-warning">{finding.fixability.reason}</p>
          ) : null}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ShadButton
              variant="ghost"
              size="icon-sm"
              aria-label={`Actions for ${finding.title}`}
              className="shrink-0"
            >
              <MoreHorizontal />
            </ShadButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {fixable ? (
              <DropdownMenuItem onSelect={() => onFix([finding])}>Fix only this</DropdownMenuItem>
            ) : null}
            {canTriage(finding) ? (
              <>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>Mute for…</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <MuteItems
                      onMute={(days) => triage.run([finding], { action: 'mute', days })}
                      onCustom={() => setMuting(true)}
                    />
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuItem onSelect={() => triage.run([finding], { action: 'ignore' })}>
                  Ignore
                </DropdownMenuItem>
              </>
            ) : null}
            {canReopen(finding) ? (
              <DropdownMenuItem onSelect={() => triage.run([finding], { action: 'reopen' })}>
                Reopen
              </DropdownMenuItem>
            ) : null}
            {finding.activeRunId ? (
              <DropdownMenuItem asChild>
                <Link to={`/runs/${finding.activeRunId}`}>View run</Link>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {muting ? (
        <CustomMuteDialog
          count={1}
          onMute={(days) => triage.run([finding], { action: 'mute', days })}
          onClose={() => setMuting(false)}
        />
      ) : null}
      {open ? (
        <div className="border-t bg-muted/20 px-4 py-4 pl-[3.25rem]">
          <FindingDetails finding={finding} />
        </div>
      ) : null}
    </li>
  );
}

import type { Finding } from '@openfix/shared';
import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button as ShadButton } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { useFindingActions } from '../../api/hooks';
import { KIND_LABEL, detailString } from '../../lib/finding';
import { relativeTime } from '../../lib/format';
import { SeverityBadge } from '../../ui';
import { FindingDetails } from './FindingDetails';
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
  parts.push(`seen ${relativeTime(finding.lastSeenAt)}`);
  return parts.join(' · ');
}

export function FindingRow({ finding, selection, onFix }: FindingRowProps) {
  const [open, setOpen] = useState(false);
  const { ignore, reopen } = useFindingActions();
  const fixable = selection.isFixable(finding);

  return (
    <li className={cn('border-b last:border-b-0', open && 'bg-muted/30')}>
      <div className="flex items-start gap-3 px-4 py-3">
        <div className="mt-0.5 grid size-5 shrink-0 place-items-center">
          {fixable ? (
            <Checkbox
              aria-label={`Select ${finding.title}`}
              checked={selection.isSelected(finding)}
              onCheckedChange={(on) => selection.toggle(finding, on === true)}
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
            {finding.status === 'open' ? (
              <DropdownMenuItem onSelect={() => ignore.mutate(finding.id)}>Ignore</DropdownMenuItem>
            ) : null}
            {finding.status === 'ignored' ? (
              <DropdownMenuItem onSelect={() => reopen.mutate(finding.id)}>Reopen</DropdownMenuItem>
            ) : null}
            {finding.activeRunId ? (
              <DropdownMenuItem asChild>
                <Link to={`/runs/${finding.activeRunId}`}>View run</Link>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {open ? (
        <div className="border-t bg-muted/20 px-4 py-4 pl-[3.25rem]">
          <FindingDetails finding={finding} />
        </div>
      ) : null}
    </li>
  );
}

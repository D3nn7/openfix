import type { Finding, Resource } from '@openfix/shared';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { useFindingActions } from '../../api/hooks';
import { KIND_LABEL, detailString } from '../../lib/finding';
import { relativeTime } from '../../lib/format';
import { Button, SeverityBadge, linkClass } from '../../ui';
import { FindingDetails } from './FindingDetails';
import type { FindingSelection } from './useFindingSelection';

interface FindingRowProps {
  finding: Finding;
  resource: Resource | undefined;
  selection: FindingSelection;
  onFix: (findings: Finding[]) => void;
  showApplication?: boolean;
}

function metaLine(finding: Finding): string {
  const parts: string[] = [KIND_LABEL[finding.kind]];
  const pkg = detailString(finding.details, 'package');
  const installed = detailString(finding.details, 'installedVersion');
  const fixedIn = detailString(finding.details, 'fixedIn');
  if (pkg) parts.push(`${pkg}${installed ? ` ${installed}` : ''}${fixedIn ? ` → ${fixedIn}` : ''}`);
  if (finding.status !== 'open') parts.push(finding.status);
  parts.push(`seen ${relativeTime(finding.lastSeenAt)}`);
  return parts.join(' · ');
}

export function FindingRow({
  finding,
  resource,
  selection,
  onFix,
  showApplication,
}: FindingRowProps) {
  const [open, setOpen] = useState(false);
  const { ignore, reopen } = useFindingActions();
  const fixable = selection.isFixable(finding);

  return (
    <li className={cn('border-b last:border-b-0', open && 'bg-muted/30')}>
      <div className="flex items-start gap-3 px-5 py-3.5">
        <Checkbox
          className="mt-1"
          aria-label={`Select ${finding.title}`}
          checked={selection.isSelected(finding)}
          disabled={!fixable}
          onCheckedChange={(on) => selection.toggle(finding, on === true)}
        />
        <div className="grid min-w-0 flex-1 gap-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <SeverityBadge severity={finding.severity} />
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              className="inline-flex min-w-0 items-center gap-1 text-left text-sm font-medium hover:text-link"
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
          {showApplication ? (
            <p className="pl-1 text-xs text-muted-foreground">
              {resource ? (
                <Link to={`/applications/${resource.id}`} className={linkClass}>
                  {finding.resourceName}
                </Link>
              ) : (
                finding.resourceName
              )}
            </p>
          ) : null}
          {resource && !resource.fixable && finding.status === 'open' ? (
            <p className="pl-1 text-xs text-warning">{resource.fixableReason}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {finding.activeRunId ? (
            <Link to={`/runs/${finding.activeRunId}`} className={`${linkClass} text-sm`}>
              View run
            </Link>
          ) : (
            <>
              <Button
                small
                disabled={!fixable}
                title={
                  selection.isBusy(finding)
                    ? 'A fix run for this application is already in progress'
                    : undefined
                }
                onClick={() => onFix([finding])}
              >
                Fix
              </Button>
              {finding.status === 'open' ? (
                <Button small variant="ghost" onClick={() => ignore.mutate(finding.id)}>
                  Ignore
                </Button>
              ) : finding.status === 'ignored' ? (
                <Button small variant="ghost" onClick={() => reopen.mutate(finding.id)}>
                  Reopen
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>
      {open ? (
        <div className="border-t bg-muted/20 px-5 py-4 pl-[3.25rem]">
          <FindingDetails finding={finding} />
        </div>
      ) : null}
    </li>
  );
}

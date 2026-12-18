import { isRunActive, type Run } from '@openfix/shared';
import { ExternalLink, MoreHorizontal, PanelRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button as ShadButton, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useDeveloperMode, useRunActions } from '../../api/hooks';
import { ExportMenu } from '../../forms/ExportMenu';
import { formatCompact, formatDuration, relativeTime } from '../../lib/format';
import { Button, ConfirmDialog, RunStatusBadge, useTicker } from '../../ui';

type Confirm = 'cancel' | 'sandbox' | null;

interface RunHeaderProps {
  run: Run;
  live: boolean;
  panelOpen: boolean;
  onTogglePanel: () => void;
  changed: number;
}

export function RunHeader({ run, live, panelOpen, onTogglePanel, changed }: RunHeaderProps) {
  const { cancel, approve, destroySandbox } = useRunActions();
  const [confirm, setConfirm] = useState<Confirm>(null);
  const developer = useDeveloperMode();
  const active = isRunActive(run.status);
  useTicker(1000, active);

  const canCancel = active || run.status === 'awaiting_approval' || run.status === 'waiting';
  const canRemoveSandbox = run.sandbox.state === 'active' && !active;
  const end = run.finishedAt ? new Date(run.finishedAt).getTime() : Date.now();
  const duration = run.startedAt ? formatDuration(end - new Date(run.startedAt).getTime()) : null;

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3 sm:px-6">
      <div className="grid min-w-0 gap-1">
        <h1 className="sr-only">Run for {run.resourceName}</h1>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Breadcrumb>
            <BreadcrumbList className="flex-nowrap">
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link to="/runs">Runs</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage className="text-base font-semibold">
                  {run.resourceName}
                </BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          <RunStatusBadge status={run.status} />
        </div>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>{run.repoFullName}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono">
            {run.workBranch} → {run.baseBranch}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {run.findingIds.length} finding{run.findingIds.length === 1 ? '' : 's'}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {run.startedAt ? `started ${relativeTime(run.startedAt)}` : 'not started'}
            {duration ? ` · ${duration}` : ''}
          </span>
          <span aria-hidden="true">·</span>
          <span title="Input and output tokens">
            {formatCompact(run.usage.inputTokens + run.usage.outputTokens)} tokens
          </span>
          {live ? (
            <span className="text-success" title="Receiving live updates">
              ● live
            </span>
          ) : null}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {run.status === 'awaiting_approval' ? (
          <Button
            variant="primary"
            loading={approve.isPending}
            onClick={() => approve.mutate(run.id)}
          >
            Approve &amp; create pull request
          </Button>
        ) : null}
        {run.prUrl && run.status !== 'failed' ? (
          <a
            href={run.prUrl}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({
              variant: run.status === 'completed' ? 'default' : 'outline',
            })}
          >
            <ExternalLink /> Pull request #{run.prNumber}
          </a>
        ) : null}
        {developer ? <ExportMenu path={`/api/runs/${run.id}/export`} /> : null}
        <ShadButton
          variant="outline"
          size="icon"
          className="relative"
          aria-pressed={panelOpen}
          aria-label={panelOpen ? 'Hide changes and logs' : 'Show changes and logs'}
          title={panelOpen ? 'Hide changes and logs' : 'Show changes and logs'}
          onClick={onTogglePanel}
        >
          <PanelRight />
          {changed > 0 && !panelOpen ? (
            <span className="absolute -top-1.5 -right-1.5 grid min-w-4 place-items-center rounded-sm bg-primary px-1 text-[10px] leading-4 font-semibold text-primary-foreground tabular-nums">
              {changed}
            </span>
          ) : null}
        </ShadButton>
        {canCancel || canRemoveSandbox ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <ShadButton variant="outline" size="icon" aria-label="More actions">
                <MoreHorizontal />
              </ShadButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canCancel ? (
                <DropdownMenuItem variant="destructive" onSelect={() => setConfirm('cancel')}>
                  Cancel run
                </DropdownMenuItem>
              ) : null}
              {canCancel && canRemoveSandbox ? <DropdownMenuSeparator /> : null}
              {canRemoveSandbox ? (
                <DropdownMenuItem variant="destructive" onSelect={() => setConfirm('sandbox')}>
                  Remove sandbox
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title="Cancel this run?"
        description="The agents stop and the sandbox is removed. Nothing is pushed."
        confirmLabel="Cancel run"
        cancelLabel="Keep running"
        onConfirm={() => cancel.mutate(run.id)}
      />
      <ConfirmDialog
        open={confirm === 'sandbox'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title="Remove the sandbox?"
        description={
          run.prUrl
            ? 'The container and its workspace are deleted. The pull request keeps its changes.'
            : 'The container and its workspace are deleted. Changes that are not in a pull request are lost.'
        }
        confirmLabel="Remove sandbox"
        onConfirm={() => destroySandbox.mutate(run.id)}
      />
    </header>
  );
}

import { isRunActive, type Run, type RunDiff, type RunEventRecord } from '@openfix/shared';
import { ArrowLeft, ChevronDown, ChevronRight, ExternalLink, File, Folder } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { useRun, useRunActions, useRunDiff, useRunFile, useRunFiles } from '../api/hooks';
import { buildActivity, itemsOfAgent } from '../lib/activity';
import { parsePatch } from '../lib/diff';
import {
  RUN_STATUS_META,
  formatBytes,
  formatCompact,
  formatDuration,
  joinPath,
  parentPath,
  relativeTime,
} from '../lib/format';
import { useRunStream } from '../lib/useRunStream';
import {
  Button,
  ConfirmButton,
  EmptyState,
  ErrorState,
  Loading,
  PageHead,
  Panel,
  ProgressBar,
  QueryBoundary,
  StatusDot,
  Tabs,
  linkClass,
  useTicker,
} from '../ui';
import { ChatView } from './run/ChatView';
import { LogView } from './run/LogView';

type TabId = 'chat' | 'coordinator' | 'worker' | 'changes' | 'files';

const DIFF_LINE: Record<string, string> = {
  file: 'mt-3 font-semibold text-foreground first:mt-0',
  meta: 'text-muted-foreground',
  hunk: 'bg-info/10 text-info',
  add: 'bg-success/10 text-success',
  del: 'bg-destructive/10 text-destructive',
  ctx: 'text-foreground/80',
};

function DiffView({ diff }: { diff: RunDiff }) {
  const lines = useMemo(() => parsePatch(diff.patch), [diff.patch]);
  return (
    <div className="grid grid-cols-1 gap-3">
      <Panel title={`${diff.files.length} file${diff.files.length === 1 ? '' : 's'} changed`} flush>
        <Table>
          <TableBody>
            {diff.files.map((file) => (
              <TableRow key={file.path}>
                <TableCell className="pl-5 font-mono text-xs">{file.path}</TableCell>
                <TableCell className="w-16 text-right font-mono text-xs text-success">
                  +{file.additions}
                </TableCell>
                <TableCell className="w-16 pr-5 text-right font-mono text-xs text-destructive">
                  -{file.deletions}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>
      <div
        className="max-h-[60vh] overflow-auto rounded-xl border bg-card py-2 font-mono text-xs leading-relaxed focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        role="region"
        aria-label="Patch"
        tabIndex={0}
      >
        {lines.map((line, index) => (
          <div key={index} className={cn('px-4 whitespace-pre', DIFF_LINE[line.kind])}>
            {line.text || ' '}
          </div>
        ))}
      </div>
    </div>
  );
}

function ChangesView({ run }: { run: Run }) {
  const active = run.sandbox.state === 'active';
  const diff = useRunDiff(run.id, {
    enabled: active,
    refetchInterval: active && run.status === 'running' ? 10_000 : false,
  });
  if (!active)
    return <EmptyState>The sandbox was removed. The pull request keeps the changes.</EmptyState>;
  return (
    <QueryBoundary query={diff}>
      {diff.data && diff.data.files.length === 0 ? (
        <EmptyState>No changes yet.</EmptyState>
      ) : diff.data ? (
        <DiffView diff={diff.data} />
      ) : null}
    </QueryBoundary>
  );
}

const FILE_ROW =
  'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none';

function FilesView({ run }: { run: Run }) {
  const active = run.sandbox.state === 'active';
  const [path, setPath] = useState('/workspace');
  const [file, setFile] = useState<string | null>(null);
  const files = useRunFiles(run.id, path, active);
  const content = useRunFile(run.id, file);
  if (!active) return <EmptyState>The sandbox was removed.</EmptyState>;
  return (
    <div className="grid gap-4 md:grid-cols-[18rem_minmax(0,1fr)]">
      <div className="max-h-[60vh] overflow-y-auto rounded-xl border bg-card p-2">
        <div className="truncate px-2 pb-2 font-mono text-xs text-muted-foreground" title={path}>
          {path}
        </div>
        {path !== '/workspace' ? (
          <button
            type="button"
            className={FILE_ROW}
            onClick={() => {
              setPath(parentPath(path));
              setFile(null);
            }}
          >
            <Folder className="size-4 shrink-0 text-brand" /> ..
          </button>
        ) : null}
        {files.isPending ? <Loading /> : null}
        {files.isError ? <ErrorState error={files.error} /> : null}
        {(files.data ?? []).map((entry) => (
          <button
            type="button"
            key={entry.name}
            className={cn(FILE_ROW, joinPath(path, entry.name) === file && 'bg-accent')}
            onClick={() => {
              const next = joinPath(path, entry.name);
              if (entry.type === 'dir') {
                setPath(next);
                setFile(null);
              } else setFile(next);
            }}
          >
            {entry.type === 'dir' ? (
              <Folder className="size-4 shrink-0 text-brand" />
            ) : (
              <File className="size-4 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 flex-1 truncate">{entry.name}</span>
            {entry.type === 'file' ? (
              <span className="text-xs text-muted-foreground">{formatBytes(entry.size)}</span>
            ) : null}
          </button>
        ))}
      </div>
      <div className="min-w-0">
        {!file ? <EmptyState>Select a file to view it.</EmptyState> : null}
        {file && content.isPending ? <Loading /> : null}
        {file && content.isError ? <ErrorState error={content.error} /> : null}
        {file && content.data ? (
          <div className="grid grid-cols-1 gap-2">
            <div className="truncate font-mono text-xs text-muted-foreground">{file}</div>
            {content.data.binary ? (
              <EmptyState>Binary file.</EmptyState>
            ) : (
              <pre
                className="max-h-[60vh] overflow-auto rounded-xl border bg-card p-4 font-mono text-xs leading-relaxed focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                tabIndex={0}
              >
                {content.data.content}
                {content.data.truncated ? '\n[truncated]' : ''}
              </pre>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

function DetailsList({ run, end }: { run: Run; end: number }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 border-t px-4 py-3 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
      <Row label="Findings">
        {run.findingIds.length}{' '}
        <Link to="/findings" className="text-muted-foreground hover:underline">
          view
        </Link>
      </Row>
      <Row label="Tokens">
        {formatCompact(run.usage.inputTokens)} in · {formatCompact(run.usage.outputTokens)} out ·{' '}
        <span className="text-muted-foreground">{run.trigger}</span>
      </Row>
      <Row label="Started">
        {run.startedAt
          ? `${relativeTime(run.startedAt)} · ${formatDuration(end - new Date(run.startedAt).getTime())}`
          : '–'}
      </Row>
      <Row label="Sandbox">
        {run.sandbox.state}
        {run.sandbox.name ? (
          <span className="text-muted-foreground"> · {run.sandbox.name}</span>
        ) : null}
        {run.sandbox.state === 'active' && run.sandbox.expiresAt ? (
          <span className="text-muted-foreground">
            {' '}
            · expires {relativeTime(run.sandbox.expiresAt)}
          </span>
        ) : null}
      </Row>
    </dl>
  );
}

function RunBody({ run, records }: { run: Run; records: RunEventRecord[] }) {
  const [tab, setTab] = useState<TabId>('chat');
  const [details, setDetails] = useState(false);
  const { cancel, approve, destroySandbox } = useRunActions();
  const active = isRunActive(run.status);
  useTicker(1000, active);
  const meta = RUN_STATUS_META[run.status];
  const end = run.finishedAt ? new Date(run.finishedAt).getTime() : Date.now();
  const activity = useMemo(() => buildActivity(records), [records]);
  const open = active || run.status === 'awaiting_approval' || run.status === 'waiting';

  return (
    <>
      <div
        className={cn(
          'overflow-hidden rounded-xl border bg-card shadow-xs',
          run.status === 'failed' && 'border-destructive/40',
          run.status === 'waiting' && 'border-brand/40',
        )}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 text-sm">
          <span className="inline-flex items-center gap-2 font-medium">
            <StatusDot tone={meta.tone} />
            {meta.label}
          </span>
          <span className="min-w-0 break-words">
            {run.repoFullName}{' '}
            <span className="font-mono text-xs text-muted-foreground">
              {run.workBranch} → {run.baseBranch}
            </span>
          </span>
          {run.prUrl ? (
            <a
              href={run.prUrl}
              target="_blank"
              rel="noreferrer"
              className={cn(linkClass, 'inline-flex items-center gap-1')}
            >
              PR #{run.prNumber} <ExternalLink className="size-3.5" />
            </a>
          ) : null}
          {active ? <ProgressBar label="Run in progress" width={16} /> : null}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {open ? (
              <ConfirmButton
                small
                title="Cancel this run?"
                description="The agents stop and the sandbox is removed."
                confirmLabel="Cancel run"
                loading={cancel.isPending}
                onConfirm={() => cancel.mutate(run.id)}
              >
                Cancel
              </ConfirmButton>
            ) : null}
            {run.status === 'awaiting_approval' ? (
              <Button
                small
                variant="primary"
                loading={approve.isPending}
                onClick={() => approve.mutate(run.id)}
              >
                Approve &amp; create PR
              </Button>
            ) : null}
            {run.sandbox.state === 'active' && !active ? (
              <ConfirmButton
                small
                title="Remove the sandbox?"
                description="The container and its workspace are deleted. A pull request keeps its changes."
                confirmLabel="Remove"
                loading={destroySandbox.isPending}
                onConfirm={() => destroySandbox.mutate(run.id)}
              >
                Remove sandbox
              </ConfirmButton>
            ) : null}
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              aria-expanded={details}
              onClick={() => setDetails((value) => !value)}
            >
              {details ? (
                <ChevronDown className="size-3.5" />
              ) : (
                <ChevronRight className="size-3.5" />
              )}
              Details
            </button>
          </div>
        </div>
        {details ? <DetailsList run={run} end={end} /> : null}
      </div>
      <Tabs
        label="Run views"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'chat', label: 'Chat' },
          { id: 'coordinator', label: 'Coordinator' },
          { id: 'worker', label: 'Worker' },
          { id: 'changes', label: 'Changes' },
          { id: 'files', label: 'Files' },
        ]}
      />
      {tab === 'chat' ? <ChatView run={run} records={records} /> : null}
      {tab === 'coordinator' ? (
        <LogView agent="coordinator" items={itemsOfAgent(activity, 'coordinator')} />
      ) : null}
      {tab === 'worker' ? (
        <LogView agent="worker" items={itemsOfAgent(activity, 'worker')} />
      ) : null}
      {tab === 'changes' ? <ChangesView run={run} /> : null}
      {tab === 'files' ? <FilesView run={run} /> : null}
    </>
  );
}

export function RunDetailPage() {
  const { id = '' } = useParams();
  const run = useRun(id);
  const { records, connected } = useRunStream(id, run.isSuccess);

  return (
    <>
      <PageHead
        title={`Run ${id.slice(0, 8)}`}
        sub={
          run.data ? (
            <>
              {run.data.resourceName} ·{' '}
              <span className={connected ? 'text-success' : 'text-muted-foreground'}>
                {connected ? '● live' : '○ offline'}
              </span>
            </>
          ) : undefined
        }
        actions={
          <Link
            to="/runs"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" /> All runs
          </Link>
        }
      />
      <QueryBoundary query={run}>
        {run.data ? <RunBody run={run.data} records={records} /> : null}
      </QueryBoundary>
    </>
  );
}

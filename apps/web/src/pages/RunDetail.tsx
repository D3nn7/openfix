import { isRunActive, type Run, type RunDiff, type RunEventRecord } from '@openfix/shared';
import { ArrowLeft, ChevronDown, ChevronRight, ExternalLink, File, Folder } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Input as ShadInput } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { useRun, useRunActions, useRunDiff, useRunFile, useRunFiles } from '../api/hooks';
import { TOOL_LABELS, buildActivity, toolSummary, type ActivityItem } from '../lib/activity';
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
  Notice,
  PageHead,
  Panel,
  ProgressBar,
  QueryBoundary,
  Spinner,
  StatusDot,
  Tabs,
  linkClass,
  useTicker,
} from '../ui';

type TabId = 'activity' | 'changes' | 'files';

type EventTone = 'brand' | 'accent' | 'info' | 'success' | 'muted' | 'error';

const GLYPH_TONE: Record<EventTone, string> = {
  brand: 'text-brand',
  accent: 'text-link',
  info: 'text-info',
  success: 'text-success',
  muted: 'text-muted-foreground',
  error: 'text-destructive',
};

function Ev({ glyph, tone, children }: { glyph: string; tone: EventTone; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2">
      <span aria-hidden="true" className={cn('text-center', GLYPH_TONE[tone])}>
        {glyph}
      </span>
      <div className="min-w-0 break-words whitespace-pre-wrap">{children}</div>
    </div>
  );
}

function ToolItem({ item }: { item: Extract<ActivityItem, { kind: 'tool' }> }) {
  const [open, setOpen] = useState(false);
  const label = TOOL_LABELS[item.name] ?? item.name;
  const summary = toolSummary(item.name, item.input);
  const output = item.result?.output ?? '';
  const preview = output.split('\n').find((line) => line.trim() !== '') ?? '';
  return (
    <div className="grid gap-0.5">
      <Ev glyph="●" tone={item.result?.isError ? 'error' : 'success'}>
        <span className="font-semibold">{label}</span>
        <span className="text-muted-foreground">
          ({summary.length > 160 ? `${summary.slice(0, 159)}…` : summary})
        </span>
      </Ev>
      <div
        className={cn(
          'grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 text-muted-foreground',
          item.result?.isError && 'text-destructive',
        )}
      >
        <span aria-hidden="true" className="text-center">
          ⎿
        </span>
        {!item.result ? (
          <span>
            <Spinner /> running
          </span>
        ) : open ? (
          <div className="min-w-0">
            <pre className="max-h-80 overflow-auto rounded-md bg-muted/60 p-2 text-xs whitespace-pre-wrap">
              {output}
            </pre>
            <button
              type="button"
              className={cn(linkClass, 'mt-1 text-xs')}
              onClick={() => setOpen(false)}
            >
              collapse
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="min-w-0 truncate text-left hover:text-foreground hover:underline"
            onClick={() => setOpen(true)}
            title="Show output"
          >
            {preview.slice(0, 140) || '(no output)'}
            {output.includes('\n') ? ' …' : ''}
          </button>
        )}
      </div>
    </div>
  );
}

function TaskItem({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Ev glyph="›" tone="info">
      <button
        type="button"
        className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        Task prompt
      </button>
      {open ? <div className="mt-1 text-muted-foreground">{text}</div> : null}
    </Ev>
  );
}

function ActivityRow({ item }: { item: ActivityItem }) {
  switch (item.kind) {
    case 'assistant':
      return (
        <Ev glyph="●" tone="brand">
          {item.text}
        </Ev>
      );
    case 'user':
      return item.author === 'openfix' ? (
        <TaskItem text={item.text} />
      ) : (
        <Ev glyph=">" tone="info">
          {item.text} <span className="text-muted-foreground">– {item.author}</span>
        </Ev>
      );
    case 'tool':
      return <ToolItem item={item} />;
    case 'status':
      return (
        <Ev glyph="◆" tone="accent">
          <span className="text-muted-foreground">
            {RUN_STATUS_META[item.status].label}
            {item.message ? ` – ${item.message}` : ''}
          </span>
        </Ev>
      );
    case 'note':
      return (
        <Ev glyph="·" tone="muted">
          <span className="text-muted-foreground">{item.text}</span>
        </Ev>
      );
    case 'error':
      return (
        <Ev glyph="✗" tone="error">
          <span className="text-destructive">{item.message}</span>
        </Ev>
      );
  }
}

function ActivityView({ run, records }: { run: Run; records: RunEventRecord[] }) {
  const items = useMemo(() => buildActivity(records), [records]);
  const container = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const { message } = useRunActions();
  const [text, setText] = useState('');

  const lastEventId = records.at(-1)?.id;
  useEffect(() => {
    const element = container.current;
    if (element && stick.current) element.scrollTop = element.scrollHeight;
  }, [items.length, lastEventId]);

  const canChat =
    run.status !== 'cancelled' && (isRunActive(run.status) || run.sandbox.state === 'active');

  const send = (event: FormEvent): void => {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    message.mutate({ id: run.id, text: value }, { onSuccess: () => setText('') });
  };

  return (
    <div className="grid grid-cols-1 gap-3">
      <div
        ref={container}
        className="grid max-h-[60vh] min-h-64 content-start gap-2.5 overflow-y-auto rounded-xl border bg-card p-4 font-mono text-[13px] leading-relaxed shadow-xs focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        tabIndex={0}
        aria-label="Run activity"
        onScroll={(event) => {
          const element = event.currentTarget;
          stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
        }}
      >
        {items.length === 0 ? (
          <EmptyState>
            <Spinner /> Waiting for the first events…
          </EmptyState>
        ) : (
          items.map((item) => <ActivityRow key={item.id} item={item} />)
        )}
      </div>
      <form className="flex items-center gap-2" onSubmit={send}>
        <div className="relative min-w-0 flex-1">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-brand"
          >
            &gt;
          </span>
          <ShadInput
            className="h-10 pl-7"
            aria-label="Message the agent"
            value={text}
            disabled={!canChat}
            maxLength={8000}
            placeholder={
              canChat
                ? run.sandbox.state === 'active' && !isRunActive(run.status)
                  ? 'Message the agent to continue in this sandbox…'
                  : 'Message the agent…'
                : 'The sandbox is gone, start a new run to continue'
            }
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <Button
          type="submit"
          variant="primary"
          disabled={!canChat || !text.trim()}
          loading={message.isPending}
        >
          Send
        </Button>
      </form>
    </div>
  );
}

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

function RunBody({ run, records }: { run: Run; records: RunEventRecord[] }) {
  const [tab, setTab] = useState<TabId>('activity');
  const { cancel, approve, destroySandbox } = useRunActions();
  const active = isRunActive(run.status);
  useTicker(1000, active);
  const meta = RUN_STATUS_META[run.status];
  const end = run.finishedAt ? new Date(run.finishedAt).getTime() : Date.now();

  return (
    <>
      <Panel
        title="Status"
        tone={run.status === 'failed' ? 'error' : 'default'}
        actions={
          <>
            {active || run.status === 'awaiting_approval' ? (
              <ConfirmButton
                small
                title="Cancel this run?"
                description="The agent stops and the sandbox is kept so you can inspect it."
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
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 font-medium">
              <StatusDot tone={meta.tone} />
              {meta.label}
            </span>
            {active ? <ProgressBar label="Run in progress" width={24} /> : null}
          </div>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
            <Row label="Repository">
              {run.repoFullName}{' '}
              <span className="font-mono text-xs text-muted-foreground">
                {run.workBranch} → {run.baseBranch}
              </span>
            </Row>
            <Row label="Pull request">
              {run.prUrl ? (
                <a
                  href={run.prUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(linkClass, 'inline-flex items-center gap-1')}
                >
                  #{run.prNumber} <ExternalLink className="size-3.5" />
                </a>
              ) : (
                <span className="text-muted-foreground">–</span>
              )}
            </Row>
            <Row label="Findings">
              {run.findingIds.length}{' '}
              <Link to="/findings" className="text-muted-foreground hover:underline">
                view
              </Link>
            </Row>
            <Row label="Tokens">
              {formatCompact(run.usage.inputTokens)} in · {formatCompact(run.usage.outputTokens)}{' '}
              out · <span className="text-muted-foreground">{run.trigger}</span>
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
          {run.error ? <Notice tone="error">{run.error}</Notice> : null}
          {run.summary && !run.error ? <Notice tone="ok">{run.summary}</Notice> : null}
        </div>
      </Panel>
      <Tabs
        label="Run views"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'activity', label: 'Activity' },
          { id: 'changes', label: 'Changes' },
          { id: 'files', label: 'Files' },
        ]}
      />
      {tab === 'activity' ? <ActivityView run={run} records={records} /> : null}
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

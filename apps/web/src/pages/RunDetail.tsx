import { isRunActive, type Run, type RunDiff, type RunEventRecord } from '@openfix/shared';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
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
  Box,
  Button,
  ConfirmButton,
  EmptyState,
  ErrorState,
  Loading,
  Notice,
  PageHead,
  ProgressBar,
  QueryBoundary,
  Spinner,
  StatusDot,
  Tabs,
  useTicker,
} from '../ui';

type TabId = 'activity' | 'changes' | 'files';

function ToolItem({ item }: { item: Extract<ActivityItem, { kind: 'tool' }> }) {
  const [open, setOpen] = useState(false);
  const label = TOOL_LABELS[item.name] ?? item.name;
  const summary = toolSummary(item.name, item.input);
  const output = item.result?.output ?? '';
  const preview = output.split('\n').find((line) => line.trim() !== '') ?? '';
  return (
    <div className="ev ev-tool">
      <span className="glyph">●</span>
      <div className="body">
        <span className="name">{label}</span>
        <span className="arg">
          ({summary.length > 160 ? `${summary.slice(0, 159)}…` : summary})
        </span>
      </div>
      {item.result ? (
        <div className={`result${item.result.isError ? ' is-error' : ''}`}>
          <span aria-hidden="true">⎿</span>
          {open ? (
            <div>
              <pre>{output}</pre>
              <button className="linkish" onClick={() => setOpen(false)}>
                collapse
              </button>
            </div>
          ) : (
            <button className="linkish truncate" onClick={() => setOpen(true)} title="Show output">
              {preview.slice(0, 140) || '(no output)'}
              {output.includes('\n') ? ' …' : ''}
            </button>
          )}
        </div>
      ) : (
        <div className="result">
          <span aria-hidden="true">⎿</span>
          <span>
            <Spinner /> running
          </span>
        </div>
      )}
    </div>
  );
}

function TaskItem({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ev ev-user">
      <span className="glyph">›</span>
      <div className="body">
        <button className="linkish" onClick={() => setOpen((value) => !value)}>
          {open ? '▾' : '▸'} Task prompt
        </button>
        {open ? <div className="dim">{text}</div> : null}
      </div>
    </div>
  );
}

function ActivityRow({ item }: { item: ActivityItem }) {
  switch (item.kind) {
    case 'assistant':
      return (
        <div className="ev ev-assistant">
          <span className="glyph">●</span>
          <div className="body">{item.text}</div>
        </div>
      );
    case 'user':
      return item.author === 'openfix' ? (
        <TaskItem text={item.text} />
      ) : (
        <div className="ev ev-user">
          <span className="glyph">&gt;</span>
          <div className="body">
            {item.text} <span className="faint">– {item.author}</span>
          </div>
        </div>
      );
    case 'tool':
      return <ToolItem item={item} />;
    case 'status':
      return (
        <div className="ev ev-status">
          <span className="glyph">✻</span>
          <div className="body">
            {RUN_STATUS_META[item.status].label}
            {item.message ? ` – ${item.message}` : ''}
          </div>
        </div>
      );
    case 'note':
      return (
        <div className="ev ev-note">
          <span className="glyph">·</span>
          <div className="body">{item.text}</div>
        </div>
      );
    case 'error':
      return (
        <div className="ev ev-error">
          <span className="glyph">✗</span>
          <div className="body">{item.message}</div>
        </div>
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
    <div className="stack-sm">
      <div
        ref={container}
        className="activity"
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
      <form className="chat" onSubmit={send}>
        <div className="prompt">
          <input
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
        <Button type="submit" disabled={!canChat || !text.trim()} loading={message.isPending}>
          Send
        </Button>
      </form>
    </div>
  );
}

function DiffView({ diff }: { diff: RunDiff }) {
  const lines = useMemo(() => parsePatch(diff.patch), [diff.patch]);
  return (
    <div className="stack-sm">
      <table className="table">
        <tbody>
          {diff.files.map((file) => (
            <tr key={file.path}>
              <td>{file.path}</td>
              <td className="ok nowrap">+{file.additions}</td>
              <td className="error nowrap">-{file.deletions}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="diff" role="region" aria-label="Patch" tabIndex={0}>
        {lines.map((line, index) => (
          <div key={index} className={`line ${line.kind}`}>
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

function FilesView({ run }: { run: Run }) {
  const active = run.sandbox.state === 'active';
  const [path, setPath] = useState('/workspace');
  const [file, setFile] = useState<string | null>(null);
  const files = useRunFiles(run.id, path, active);
  const content = useRunFile(run.id, file);
  if (!active) return <EmptyState>The sandbox was removed.</EmptyState>;
  return (
    <div className="filebrowser">
      <div className="filelist">
        <div className="dim truncate" title={path}>
          {path}
        </div>
        {path !== '/workspace' ? (
          <button
            onClick={() => {
              setPath(parentPath(path));
              setFile(null);
            }}
          >
            ▸ ..
          </button>
        ) : null}
        {files.isPending ? <Loading /> : null}
        {files.isError ? <ErrorState error={files.error} /> : null}
        {(files.data ?? []).map((entry) => (
          <button
            key={entry.name}
            onClick={() => {
              const next = joinPath(path, entry.name);
              if (entry.type === 'dir') {
                setPath(next);
                setFile(null);
              } else setFile(next);
            }}
          >
            <span className={entry.type === 'dir' ? 'accent' : 'faint'}>
              {entry.type === 'dir' ? '▸' : '·'}
            </span>
            <span className="truncate">{entry.name}</span>
            {entry.type === 'file' ? <span className="size">{formatBytes(entry.size)}</span> : null}
          </button>
        ))}
      </div>
      <div>
        {!file ? <EmptyState>Select a file to view it.</EmptyState> : null}
        {file && content.isPending ? <Loading /> : null}
        {file && content.isError ? <ErrorState error={content.error} /> : null}
        {file && content.data ? (
          <div className="stack-sm">
            <div className="dim truncate">{file}</div>
            {content.data.binary ? (
              <EmptyState>Binary file.</EmptyState>
            ) : (
              <pre className="codeview" tabIndex={0}>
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

function RunBody({ run, records }: { run: Run; records: RunEventRecord[] }) {
  const [tab, setTab] = useState<TabId>('activity');
  const { cancel, approve, destroySandbox } = useRunActions();
  const active = isRunActive(run.status);
  useTicker(1000, active);
  const meta = RUN_STATUS_META[run.status];
  const end = run.finishedAt ? new Date(run.finishedAt).getTime() : Date.now();

  return (
    <>
      <Box
        title="Status"
        tone={run.status === 'failed' ? 'error' : 'default'}
        actions={
          <>
            {active || run.status === 'awaiting_approval' ? (
              <ConfirmButton
                small
                confirmLabel="Cancel run?"
                loading={cancel.isPending}
                onConfirm={() => cancel.mutate(run.id)}
              >
                Cancel
              </ConfirmButton>
            ) : null}
            {run.status === 'awaiting_approval' ? (
              <>
                {' '}
                <Button
                  small
                  variant="primary"
                  loading={approve.isPending}
                  onClick={() => approve.mutate(run.id)}
                >
                  Approve &amp; create PR
                </Button>
              </>
            ) : null}
            {run.sandbox.state === 'active' && !active ? (
              <>
                {' '}
                <ConfirmButton
                  small
                  confirmLabel="Remove?"
                  loading={destroySandbox.isPending}
                  onConfirm={() => destroySandbox.mutate(run.id)}
                >
                  Remove sandbox
                </ConfirmButton>
              </>
            ) : null}
          </>
        }
      >
        <div className="stack-sm">
          <div className="row">
            <span>
              <StatusDot tone={meta.tone} />
              {meta.label}
            </span>
            {active ? <ProgressBar label="Run in progress" width={24} /> : null}
          </div>
          <table className="table">
            <tbody>
              <tr>
                <td className="dim">Repository</td>
                <td>
                  {run.repoFullName}{' '}
                  <span className="faint">
                    {run.workBranch} → {run.baseBranch}
                  </span>
                </td>
              </tr>
              <tr>
                <td className="dim">Pull request</td>
                <td>
                  {run.prUrl ? (
                    <a href={run.prUrl} target="_blank" rel="noreferrer">
                      #{run.prNumber} ↗
                    </a>
                  ) : (
                    <span className="faint">–</span>
                  )}
                </td>
              </tr>
              <tr>
                <td className="dim">Findings</td>
                <td>
                  {run.findingIds.length}{' '}
                  <Link to="/findings" className="faint">
                    view
                  </Link>
                </td>
              </tr>
              <tr>
                <td className="dim">Tokens</td>
                <td>
                  {formatCompact(run.usage.inputTokens)} in ·{' '}
                  {formatCompact(run.usage.outputTokens)} out ·{' '}
                  <span className="faint">{run.trigger}</span>
                </td>
              </tr>
              <tr>
                <td className="dim">Started</td>
                <td>
                  {run.startedAt
                    ? `${relativeTime(run.startedAt)} · ${formatDuration(end - new Date(run.startedAt).getTime())}`
                    : '–'}
                </td>
              </tr>
              <tr>
                <td className="dim">Sandbox</td>
                <td>
                  {run.sandbox.state}
                  {run.sandbox.name ? <span className="faint"> · {run.sandbox.name}</span> : null}
                  {run.sandbox.state === 'active' && run.sandbox.expiresAt ? (
                    <span className="faint"> · expires {relativeTime(run.sandbox.expiresAt)}</span>
                  ) : null}
                </td>
              </tr>
            </tbody>
          </table>
          {run.error ? <Notice tone="error">{run.error}</Notice> : null}
          {run.summary && !run.error ? <Notice tone="ok">{run.summary}</Notice> : null}
        </div>
      </Box>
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
              <span className={connected ? 'ok' : 'faint'}>
                {connected ? '● live' : '○ offline'}
              </span>
            </>
          ) : undefined
        }
        actions={<Link to="/runs">◂ All runs</Link>}
      />
      <QueryBoundary query={run}>
        {run.data ? <RunBody run={run.data} records={records} /> : null}
      </QueryBoundary>
    </>
  );
}

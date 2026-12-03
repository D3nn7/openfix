import type { AgentName } from '@openfix/shared';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { TOOL_LABELS, toolSummary, type ActivityItem } from '../../lib/activity';
import { RUN_STATUS_META } from '../../lib/format';
import { EmptyState, Spinner, linkClass } from '../../ui';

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

function FoldedText({ label, text }: { label: string; text: string }) {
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
        {label}
      </button>
      {open ? <div className="mt-1 text-muted-foreground">{text}</div> : null}
    </Ev>
  );
}

function LogRow({ item }: { item: ActivityItem }) {
  switch (item.kind) {
    case 'assistant':
      return (
        <Ev glyph="●" tone="brand">
          {item.text}
        </Ev>
      );
    case 'user':
      if (item.author === 'openfix')
        return <FoldedText label="Platform message" text={item.text} />;
      if (item.author === 'coordinator')
        return <FoldedText label="Task from the coordinator" text={item.text} />;
      return (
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

const EMPTY_TEXT: Record<AgentName, string> = {
  coordinator: 'Waiting for the first events…',
  worker: 'The worker has not received a task yet.',
};

/** The raw, terminal-like log of one agent. */
export function LogView({ agent, items }: { agent: AgentName; items: ActivityItem[] }) {
  const container = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastId = items.at(-1)?.id;

  useEffect(() => {
    const element = container.current;
    if (element && stick.current) element.scrollTop = element.scrollHeight;
  }, [items.length, lastId]);

  return (
    <div
      ref={container}
      className="grid max-h-[65vh] min-h-64 content-start gap-2.5 overflow-y-auto rounded-xl border bg-card p-4 font-mono text-[13px] leading-relaxed shadow-xs focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      tabIndex={0}
      aria-label={`${agent === 'coordinator' ? 'Coordinator' : 'Worker'} log`}
      onScroll={(event) => {
        const element = event.currentTarget;
        stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
      }}
    >
      {items.length === 0 ? (
        <EmptyState>{EMPTY_TEXT[agent]}</EmptyState>
      ) : (
        items.map((item) => <LogRow key={item.id} item={item} />)
      )}
    </div>
  );
}

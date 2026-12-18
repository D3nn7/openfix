import { isRunActive, type Run } from '@openfix/shared';
import { ArrowUp, ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from '@/components/ui/input-group';
import { Kbd } from '@/components/ui/kbd';
import { Marker, MarkerContent } from '@/components/ui/marker';
import { Message, MessageAvatar, MessageContent, MessageHeader } from '@/components/ui/message';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller';
import { cn } from '@/lib/utils';
import { errorMessage } from '../../api/client';
import { useRunActions } from '../../api/hooks';
import { TOOL_LABELS } from '../../lib/activity';
import {
  buildChat,
  workingAgent,
  type ChatItem,
  type Delegation,
  type WorkerStep,
} from '../../lib/chat';
import { RUN_STATUS_LABEL } from '../../lib/format';
import { chatLockReason } from '../../lib/run';
import { Markdown, Spinner, useToast } from '../../ui';
import { ResultCard, hasOutcome } from './ResultCard';
import { latestReadiness, type RunEventRecord } from '@openfix/shared';

const AVATAR = 'size-7 min-w-7 self-start rounded-md text-xs font-semibold';
const INDENT = 'pl-9';

function CoordinatorAvatar() {
  return (
    <MessageAvatar className={cn(AVATAR, 'bg-brand/15 text-brand')}>
      <span aria-hidden="true">◆</span>
    </MessageAvatar>
  );
}

const STATE_LABEL: Record<Delegation['state'], string> = {
  running: 'working',
  done: 'done',
  failed: 'failed',
  paused: 'paused',
};

const STATE_TONE: Record<Delegation['state'], string> = {
  running: 'text-muted-foreground',
  done: 'text-success',
  failed: 'text-destructive',
  paused: 'text-warning',
};

function StepLine({ step }: { step: WorkerStep }) {
  if (step.kind === 'text') {
    return <p className="whitespace-pre-line text-foreground/90">{step.text}</p>;
  }
  const label = TOOL_LABELS[step.tool ?? ''] ?? step.tool;
  return (
    <p className="flex min-w-0 items-baseline gap-1.5 font-mono text-xs">
      <span
        aria-hidden="true"
        className={step.result?.isError ? 'text-destructive' : 'text-success'}
      >
        {step.result ? '●' : '○'}
      </span>
      <span className="font-semibold">{label}</span>
      <span className="min-w-0 truncate text-muted-foreground">{step.text}</span>
    </p>
  );
}

function DelegationCard({ item, live }: { item: Delegation; live: boolean }) {
  const [open, setOpen] = useState(false);
  const running = item.state === 'running' && live;
  const lastTool = [...item.steps].reverse().find((step) => step.kind === 'tool');
  const headline =
    running && lastTool
      ? `${TOOL_LABELS[lastTool.tool ?? ''] ?? lastTool.tool} ${lastTool.text}`
      : item.task;
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="rounded-md border bg-muted/30">
        <CollapsibleTrigger className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          {open ? (
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span aria-hidden="true" className="text-link">
            ▸
          </span>
          <span className="font-medium">Worker</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{headline}</span>
          <span className={cn('shrink-0 text-xs', STATE_TONE[item.state])}>
            {running ? <Spinner /> : null} {running ? STATE_LABEL.running : STATE_LABEL[item.state]}
            {item.steps.length > 0 ? ` · ${item.steps.length} steps` : ''}
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="grid gap-3 border-t px-3 py-3 text-sm">
            <div className="grid gap-1">
              <span className="text-xs font-medium text-muted-foreground">Task</span>
              <p className="whitespace-pre-line">{item.task}</p>
            </div>
            {item.steps.length > 0 ? (
              <div className="grid gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">Steps</span>
                {item.steps.map((step) => (
                  <StepLine key={step.id} step={step} />
                ))}
              </div>
            ) : null}
            {item.report ? (
              <div className="grid gap-1">
                <span className="text-xs font-medium text-muted-foreground">Report</span>
                <Markdown text={item.report} />
              </div>
            ) : null}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

function TaskRow({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <Marker variant="separator">
        <CollapsibleTrigger className="inline-flex items-center gap-1 rounded-sm text-xs outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          Task prompt
        </CollapsibleTrigger>
      </Marker>
      <CollapsibleContent>
        <pre className="mt-3 max-h-72 overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
          {text}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}

function ChatRow({
  item,
  startsTurn,
  live,
}: {
  item: ChatItem;
  startsTurn: boolean;
  live: boolean;
}) {
  switch (item.kind) {
    case 'task':
      return <TaskRow text={item.text} />;
    case 'operator':
      return (
        <Message align="end">
          <MessageContent>
            <Bubble variant="secondary" align="end">
              <BubbleContent className="whitespace-pre-wrap">{item.text}</BubbleContent>
            </Bubble>
          </MessageContent>
        </Message>
      );
    case 'coordinator':
      return (
        <Message>
          {startsTurn ? <CoordinatorAvatar /> : <span className="w-7 shrink-0" />}
          <MessageContent>
            {startsTurn ? <MessageHeader className="px-0">Coordinator</MessageHeader> : null}
            <Bubble variant="ghost">
              <BubbleContent>
                <Markdown text={item.text} />
              </BubbleContent>
            </Bubble>
          </MessageContent>
        </Message>
      );
    case 'delegation':
      return (
        <div className={INDENT}>
          <DelegationCard item={item} live={live} />
        </div>
      );
    case 'review': {
      const shown = item.entries.slice(0, 3).join(', ');
      const more = item.entries.length > 3 ? ` +${item.entries.length - 3}` : '';
      return (
        <Marker className={cn(INDENT, 'text-xs')}>
          <span aria-hidden="true">◇</span>
          <MarkerContent className="truncate">
            Looked at {shown}
            {more}
          </MarkerContent>
        </Marker>
      );
    }
    case 'status': {
      return (
        <Marker variant="separator" className="text-xs">
          <MarkerContent className={item.status === 'failed' ? 'text-destructive' : undefined}>
            {RUN_STATUS_LABEL[item.status]}
            {item.message ? ` – ${item.message}` : ''}
          </MarkerContent>
        </Marker>
      );
    }
    case 'note':
      return (
        <Marker className={cn(INDENT, 'text-xs')}>
          <span aria-hidden="true">·</span>
          <MarkerContent>{item.text}</MarkerContent>
        </Marker>
      );
    case 'error':
      return (
        <Message>
          <MessageAvatar className={cn(AVATAR, 'bg-destructive/15 text-destructive')}>
            <span aria-hidden="true">✗</span>
          </MessageAvatar>
          <MessageContent>
            <Bubble variant="destructive">
              <BubbleContent>{item.message}</BubbleContent>
            </Bubble>
          </MessageContent>
        </Message>
      );
  }
}

const CREW_KINDS = new Set<ChatItem['kind']>(['coordinator', 'delegation', 'review']);

function workingText(run: Run, who: 'coordinator' | 'worker'): string {
  if (run.status === 'queued') return 'Waiting for a free slot…';
  if (run.status === 'provisioning') return 'Preparing the sandbox…';
  if (run.status === 'finalizing') return 'Collecting the changes…';
  return who === 'worker' ? 'The worker is on it…' : 'The coordinator is thinking…';
}

function composerPlaceholder(run: Run): string {
  if (run.status === 'waiting') return 'Answer the coordinator…';
  if (isRunActive(run.status)) return 'Message the coordinator…';
  if (run.status === 'awaiting_approval') return 'Ask for changes before you approve…';
  return 'Ask a question or request changes…';
}

interface PendingMessage {
  text: string;
  afterId: number;
}

export function ChatView({
  run,
  records,
  onReview,
}: {
  run: Run;
  records: RunEventRecord[];
  onReview: () => void;
}) {
  const items = useMemo(() => buildChat(records), [records]);
  const readiness = useMemo(
    () => latestReadiness(records.map((record) => record.event)),
    [records],
  );
  const { message } = useRunActions();
  const toast = useToast();
  const [text, setText] = useState('');
  const [pending, setPending] = useState<PendingMessage | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  const active = isRunActive(run.status);
  const lockReason = chatLockReason(run);
  const canChat = lockReason === null;
  const lastId = records.at(-1)?.id ?? 0;
  const delivered =
    pending !== null &&
    items.some(
      (item) => item.kind === 'operator' && item.id > pending.afterId && item.text === pending.text,
    );
  const who = workingAgent(items);

  const submit = (): void => {
    const value = text.trim();
    if (!value || !canChat || message.isPending) return;
    setPending({ text: value, afterId: lastId });
    setText('');
    message.mutate(
      { id: run.id, text: value },
      {
        onSuccess: () => textarea.current?.focus(),
        onError: (error) => {
          setPending(null);
          setText(value);
          toast.error(errorMessage(error));
        },
      },
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1">
        <MessageScrollerProvider autoScroll defaultScrollPosition="end">
          <MessageScroller>
            <MessageScrollerViewport aria-label="Conversation" className="px-4 py-5 sm:px-6">
              <MessageScrollerContent className="mx-auto w-full max-w-3xl gap-5">
                {items.length === 0 ? (
                  <MessageScrollerItem>
                    <Marker className="justify-center py-8">
                      <Spinner /> <MarkerContent>Waiting for the first events…</MarkerContent>
                    </Marker>
                  </MessageScrollerItem>
                ) : null}
                {items.map((item, index) => {
                  const previous = items[index - 1];
                  const startsTurn = !previous || !CREW_KINDS.has(previous.kind);
                  return (
                    <MessageScrollerItem key={item.id} messageId={String(item.id)}>
                      <ChatRow item={item} startsTurn={startsTurn} live={active} />
                    </MessageScrollerItem>
                  );
                })}
                {pending && !delivered ? (
                  <MessageScrollerItem key="pending">
                    <Message align="end">
                      <MessageContent>
                        <Bubble variant="secondary" align="end" className="opacity-70">
                          <BubbleContent className="whitespace-pre-wrap">
                            {pending.text}
                          </BubbleContent>
                        </Bubble>
                      </MessageContent>
                    </Message>
                  </MessageScrollerItem>
                ) : null}
                {hasOutcome(run) ? (
                  <MessageScrollerItem key="result">
                    <div className={INDENT}>
                      <ResultCard run={run} readiness={readiness} onReview={onReview} />
                    </div>
                  </MessageScrollerItem>
                ) : null}
                {active ? (
                  <MessageScrollerItem key="typing">
                    <Marker className={INDENT}>
                      <Spinner />
                      <MarkerContent>{workingText(run, who)}</MarkerContent>
                    </Marker>
                  </MessageScrollerItem>
                ) : null}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton />
          </MessageScroller>
        </MessageScrollerProvider>
      </div>
      <form
        className="bg-background p-3 pt-0 sm:px-6 sm:pb-5"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          submit();
        }}
      >
        <InputGroup className="mx-auto max-w-3xl bg-card shadow-xs">
          <InputGroupTextarea
            ref={textarea}
            aria-label="Message the coordinator"
            className="max-h-48 min-h-14"
            rows={1}
            maxLength={8000}
            disabled={!canChat}
            value={text}
            placeholder={lockReason ?? composerPlaceholder(run)}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <InputGroupAddon align="block-end">
            <span className="hidden text-xs text-muted-foreground sm:inline">
              <Kbd>Enter</Kbd> to send · <Kbd>Shift</Kbd> <Kbd>Enter</Kbd> for a new line
            </span>
            <InputGroupButton
              type="submit"
              variant="default"
              size="icon-sm"
              className="ml-auto"
              aria-label="Send message"
              disabled={!canChat || !text.trim() || message.isPending}
            >
              <ArrowUp />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </form>
    </div>
  );
}

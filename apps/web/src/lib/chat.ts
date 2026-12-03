import { agentOf, type RunEventRecord, type RunStatus } from '@openfix/shared';
import { toolSummary } from './activity';

export interface WorkerStep {
  id: number;
  kind: 'text' | 'tool';
  /** Text of a reply, or the one-line summary of a tool call. */
  text: string;
  tool: string | null;
  callId: string | null;
  result: { output: string; isError: boolean } | null;
}

export type DelegationState = 'running' | 'done' | 'failed' | 'paused';

export interface Delegation {
  kind: 'delegation';
  id: number;
  callId: string;
  task: string;
  steps: WorkerStep[];
  state: DelegationState;
  /** The worker's report, or the platform note when the worker was paused or stopped. */
  report: string | null;
}

export type ChatItem =
  | { kind: 'task'; id: number; text: string }
  | { kind: 'operator'; id: number; text: string; author: string }
  | { kind: 'coordinator'; id: number; text: string }
  | Delegation
  | { kind: 'review'; id: number; entries: string[] }
  | { kind: 'summary'; id: number; text: string }
  | { kind: 'status'; id: number; status: RunStatus; message: string | undefined }
  | { kind: 'note'; id: number; text: string }
  | { kind: 'error'; id: number; message: string };

const REVIEW_TOOLS = new Set(['read_file', 'list_files', 'show_changes']);
/** Progress states the typing indicator already covers, and notes the header and logs show. */
const QUIET_STATUSES = new Set<RunStatus>(['queued', 'provisioning', 'running', 'finalizing']);
const QUIET_NOTE = /^(Sandbox |Pull request created)/;
const REPORT_PREFIX = /^Worker report \((success|failed)\):\n?/;

function delegationResult(output: string, isError: boolean): Pick<Delegation, 'state' | 'report'> {
  const match = REPORT_PREFIX.exec(output);
  if (match) {
    return {
      state: match[1] === 'success' ? 'done' : 'failed',
      report: output.replace(REPORT_PREFIX, ''),
    };
  }
  if (output.startsWith('The worker was paused')) return { state: 'paused', report: output };
  return { state: isError ? 'failed' : 'done', report: output };
}

/**
 * Turns the event log into what the operator reads: the coordinator's messages, the worker's work
 * folded into one card per delegation, and the operator's own messages.
 */
export function buildChat(records: RunEventRecord[]): ChatItem[] {
  const items: ChatItem[] = [];
  const delegations = new Map<string, Delegation>();
  let open: Delegation | null = null;
  let sawTask = false;

  for (const { event, id } of records) {
    const agent = agentOf(event);
    if (agent === 'worker') {
      if (!open) continue;
      if (event.type === 'assistant' && event.text.trim()) {
        open.steps.push({
          id,
          kind: 'text',
          text: event.text,
          tool: null,
          callId: null,
          result: null,
        });
      } else if (event.type === 'tool_call' && event.name !== 'report') {
        open.steps.push({
          id,
          kind: 'tool',
          text: toolSummary(event.name, event.input),
          tool: event.name,
          callId: event.id,
          result: null,
        });
      } else if (event.type === 'tool_result') {
        const step = open.steps.find((entry) => entry.callId === event.id);
        if (step) step.result = { output: event.output, isError: event.isError };
      }
      continue;
    }

    switch (event.type) {
      case 'user':
        if (event.author === 'openfix') {
          // Only the first platform message is the task; later ones are nudges to the agent.
          if (!sawTask) items.push({ kind: 'task', id, text: event.text });
          sawTask = true;
        } else if (event.author !== 'coordinator') {
          items.push({ kind: 'operator', id, text: event.text, author: event.author });
        }
        break;
      case 'assistant':
        if (event.text.trim()) items.push({ kind: 'coordinator', id, text: event.text });
        break;
      case 'tool_call': {
        if (event.name === 'delegate') {
          const task = typeof event.input['task'] === 'string' ? event.input['task'] : '';
          const delegation: Delegation = {
            kind: 'delegation',
            id,
            callId: event.id,
            task,
            steps: [],
            state: 'running',
            report: null,
          };
          delegations.set(event.id, delegation);
          open = delegation;
          items.push(delegation);
        } else if (event.name === 'finish') {
          const summary = typeof event.input['summary'] === 'string' ? event.input['summary'] : '';
          if (event.input['success'] !== false && summary.trim())
            items.push({ kind: 'summary', id, text: summary });
        } else if (REVIEW_TOOLS.has(event.name)) {
          const entry = `${event.name === 'show_changes' ? 'changes' : toolSummary(event.name, event.input)}`;
          const last = items.at(-1);
          if (last?.kind === 'review') last.entries.push(entry);
          else items.push({ kind: 'review', id, entries: [entry] });
        }
        break;
      }
      case 'tool_result': {
        const delegation = delegations.get(event.id);
        if (delegation) {
          Object.assign(delegation, delegationResult(event.output, event.isError));
          if (open === delegation) open = null;
        }
        break;
      }
      case 'status':
        if (QUIET_STATUSES.has(event.status)) break;
        items.push({ kind: 'status', id, status: event.status, message: event.message });
        break;
      case 'note':
        if (!QUIET_NOTE.test(event.text)) items.push({ kind: 'note', id, text: event.text });
        break;
      case 'error':
        items.push({ kind: 'error', id, message: event.message });
        break;
      case 'usage':
        break;
    }
  }
  return items;
}

/** Who the operator is waiting for while the run is active. */
export function workingAgent(items: ChatItem[]): 'coordinator' | 'worker' {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind === 'delegation') return item.state === 'running' ? 'worker' : 'coordinator';
    if (item?.kind === 'coordinator' || item?.kind === 'operator') return 'coordinator';
  }
  return 'coordinator';
}

import { agentOf, type AgentName, type RunEventRecord, type RunStatus } from '@openfix/shared';

/** Tool calls, messages and replies belong to one agent; status, notes and errors to the run. */
export type ActivityItem =
  | { kind: 'assistant'; id: number; agent: AgentName; text: string }
  | { kind: 'user'; id: number; agent: AgentName; text: string; author: string }
  | {
      kind: 'tool';
      id: number;
      agent: AgentName;
      callId: string;
      name: string;
      input: Record<string, unknown>;
      result: { output: string; isError: boolean } | null;
    }
  | { kind: 'status'; id: number; status: RunStatus; message: string | undefined }
  | { kind: 'note'; id: number; text: string }
  | { kind: 'error'; id: number; message: string };

export function buildActivity(records: RunEventRecord[]): ActivityItem[] {
  const items: ActivityItem[] = [];
  const toolsByCall = new Map<string, Extract<ActivityItem, { kind: 'tool' }>>();

  for (const record of records) {
    const { event, id } = record;
    const agent = agentOf(event) ?? 'coordinator';
    switch (event.type) {
      case 'assistant':
        items.push({ kind: 'assistant', id, agent, text: event.text });
        break;
      case 'user':
        items.push({ kind: 'user', id, agent, text: event.text, author: event.author });
        break;
      case 'tool_call': {
        const item: Extract<ActivityItem, { kind: 'tool' }> = {
          kind: 'tool',
          id,
          agent,
          callId: event.id,
          name: event.name,
          input: event.input,
          result: null,
        };
        toolsByCall.set(event.id, item);
        items.push(item);
        break;
      }
      case 'tool_result': {
        const tool = toolsByCall.get(event.id);
        if (tool) tool.result = { output: event.output, isError: event.isError };
        break;
      }
      case 'status':
        items.push({ kind: 'status', id, status: event.status, message: event.message });
        break;
      case 'note':
        items.push({ kind: 'note', id, text: event.text });
        break;
      case 'error':
        items.push({ kind: 'error', id, message: event.message });
        break;
      case 'usage':
      case 'readiness':
        break;
    }
  }
  return items;
}

export function toolSummary(name: string, input: Record<string, unknown>): string {
  const text = (key: string): string | null => {
    const value = input[key];
    return typeof value === 'string' ? value : null;
  };
  switch (name) {
    case 'bash':
      return text('command') ?? '';
    case 'read_file':
    case 'write_file':
    case 'edit_file':
      return text('path') ?? '';
    case 'list_files':
      return text('path') ?? '.';
    case 'finish':
    case 'report':
      return input['success'] === false ? 'unsuccessful' : 'done';
    case 'delegate':
      return text('task') ?? '';
    case 'show_changes':
      return 'changes so far';
    default:
      return Object.keys(input).join(', ');
  }
}

export const TOOL_LABELS: Record<string, string> = {
  bash: 'Bash',
  read_file: 'Read',
  write_file: 'Write',
  edit_file: 'Edit',
  list_files: 'List',
  finish: 'Finish',
  report: 'Report',
  delegate: 'Delegate',
  show_changes: 'Changes',
};

/** Items of one agent's log; run-level items (status, notes, errors) show up in the coordinator's. */
export function itemsOfAgent(items: ActivityItem[], agent: AgentName): ActivityItem[] {
  return items.filter((item) => {
    if (item.kind === 'status' || item.kind === 'note' || item.kind === 'error')
      return agent === 'coordinator';
    return item.agent === agent;
  });
}

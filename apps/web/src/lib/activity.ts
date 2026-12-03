import type { RunEventRecord, RunStatus } from '@openfix/shared';

export type ActivityItem =
  | { kind: 'assistant'; id: number; text: string }
  | { kind: 'user'; id: number; text: string; author: string }
  | {
      kind: 'tool';
      id: number;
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
    switch (event.type) {
      case 'assistant':
        items.push({ kind: 'assistant', id, text: event.text });
        break;
      case 'user':
        items.push({ kind: 'user', id, text: event.text, author: event.author });
        break;
      case 'tool_call': {
        const item: Extract<ActivityItem, { kind: 'tool' }> = {
          kind: 'tool',
          id,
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
      return input['success'] === false ? 'unsuccessful' : 'done';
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
};

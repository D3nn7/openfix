import { agentOf, type AgentName, type RunEvent } from '@openfix/shared';
import type { LlmMessage, ToolCall } from '../llm/types';
import { truncateMiddle } from './text';

export const OPENFIX_AUTHOR = 'openfix';

const INTERRUPTED =
  'The execution was interrupted and its result is unknown. Re-check the current state before relying on it.';

/** Rebuilds the conversation of one agent. Each agent only sees its own events. */
export function eventsToMessages(
  events: RunEvent[],
  agent: AgentName = 'coordinator',
): LlmMessage[] {
  const messages: LlmMessage[] = [];
  let pending: { text: string; toolCalls: ToolCall[] } | null = null;
  let acceptsToolCalls = false;

  const flush = (): void => {
    if (pending && (pending.text || pending.toolCalls.length > 0)) {
      messages.push({ role: 'assistant', text: pending.text, toolCalls: pending.toolCalls });
    }
    pending = null;
  };

  for (const event of events) {
    const owner = agentOf(event);
    if (owner !== null && owner !== agent) continue;
    switch (event.type) {
      case 'user':
        flush();
        acceptsToolCalls = false;
        messages.push({ role: 'user', text: event.text });
        break;
      case 'assistant':
        flush();
        pending = { text: event.text, toolCalls: [] };
        acceptsToolCalls = true;
        break;
      case 'tool_call':
        if (!pending || !acceptsToolCalls) {
          flush();
          pending = { text: '', toolCalls: [] };
          acceptsToolCalls = true;
        }
        pending.toolCalls.push({ id: event.id, name: event.name, input: event.input });
        break;
      case 'tool_result':
        flush();
        acceptsToolCalls = false;
        messages.push({
          role: 'tool',
          toolCallId: event.id,
          content: event.output,
          isError: event.isError,
        });
        break;
      default:
        break;
    }
  }
  flush();
  return repairToolPairs(messages);
}

export function repairToolPairs(messages: LlmMessage[]): LlmMessage[] {
  const repaired: LlmMessage[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index] as LlmMessage;
    repaired.push(message);
    if (message.role !== 'assistant' || message.toolCalls.length === 0) continue;
    const answered = new Set<string>();
    let cursor = index + 1;
    while (cursor < messages.length && messages[cursor]?.role === 'tool') {
      const tool = messages[cursor] as Extract<LlmMessage, { role: 'tool' }>;
      answered.add(tool.toolCallId);
      repaired.push(tool);
      cursor += 1;
    }
    for (const call of message.toolCalls) {
      if (!answered.has(call.id)) {
        repaired.push({ role: 'tool', toolCallId: call.id, content: INTERRUPTED, isError: true });
      }
    }
    index = cursor - 1;
  }
  return repaired;
}

function sizeOf(message: LlmMessage): number {
  if (message.role === 'user') return message.text.length;
  if (message.role === 'tool') return message.content.length;
  return (
    message.text.length +
    message.toolCalls.reduce((sum, call) => sum + JSON.stringify(call.input).length, 0)
  );
}

export function compactMessages(messages: LlmMessage[], maxChars: number): LlmMessage[] {
  const total = (items: LlmMessage[]): number => items.reduce((sum, item) => sum + sizeOf(item), 0);
  if (total(messages) <= maxChars) return messages;

  const toolIndexes = messages.flatMap((message, index) =>
    message.role === 'tool' ? [index] : [],
  );
  const recentTools = new Set(toolIndexes.slice(-6));
  let compacted = messages.map((message, index): LlmMessage => {
    if (message.role !== 'tool' || recentTools.has(index) || message.content.length <= 1500)
      return message;
    return { ...message, content: truncateMiddle(message.content, 1500) };
  });
  if (total(compacted) <= maxChars) return compacted;

  let kept = 0;
  let cut = compacted.length;
  for (let index = compacted.length - 1; index > 0; index -= 1) {
    const message = compacted[index] as LlmMessage;
    kept += sizeOf(message);
    if (kept > maxChars * 0.6) break;
    if (message.role === 'assistant') cut = index;
  }
  if (cut >= compacted.length) cut = Math.max(1, compacted.length - 2);
  while (cut < compacted.length && compacted[cut]?.role === 'tool') cut += 1;
  compacted = [
    compacted[0] as LlmMessage,
    {
      role: 'user',
      text: '[Earlier steps were omitted to save space. Re-read files if you need their current state.]',
    },
    ...compacted.slice(cut),
  ];
  return compacted;
}

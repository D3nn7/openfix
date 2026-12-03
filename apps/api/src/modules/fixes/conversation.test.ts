import type { RunEvent } from '@openfix/shared';
import { describe, expect, it } from 'vitest';
import type { LlmMessage } from '../llm/types';
import { compactMessages, eventsToMessages, repairToolPairs } from './conversation';

describe('eventsToMessages', () => {
  it('groups tool calls under their assistant turn and keeps order', () => {
    const events: RunEvent[] = [
      { type: 'user', text: 'fix it', author: 'openfix' },
      { type: 'assistant', text: 'looking' },
      { type: 'tool_call', id: 'a', name: 'bash', input: { command: 'ls' } },
      { type: 'tool_call', id: 'b', name: 'read_file', input: { path: 'x' } },
      { type: 'tool_result', id: 'a', output: 'one', isError: false },
      { type: 'tool_result', id: 'b', output: 'two', isError: false },
      { type: 'note', text: 'ignored' },
    ];
    const messages = eventsToMessages(events);
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool', 'tool']);
    const assistant = messages[1];
    expect(assistant?.role === 'assistant' && assistant.toolCalls.map((call) => call.id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('creates an assistant turn for tool calls without text', () => {
    const messages = eventsToMessages([
      { type: 'user', text: 'go', author: 'openfix' },
      { type: 'tool_call', id: 'a', name: 'bash', input: {} },
      { type: 'tool_result', id: 'a', output: 'ok', isError: false },
    ]);
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool']);
  });

  it('answers interrupted tool calls with an error result', () => {
    const messages = eventsToMessages([
      { type: 'user', text: 'go', author: 'openfix' },
      { type: 'tool_call', id: 'a', name: 'bash', input: {} },
      { type: 'user', text: 'status?', author: 'me' },
    ]);
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool', 'user']);
    const tool = messages[2];
    expect(tool?.role === 'tool' && tool.isError).toBe(true);
  });
});

describe('repairToolPairs', () => {
  it('only fills in missing results', () => {
    const messages: LlmMessage[] = [
      {
        role: 'assistant',
        text: '',
        toolCalls: [
          { id: 'a', name: 'bash', input: {} },
          { id: 'b', name: 'bash', input: {} },
        ],
      },
      { role: 'tool', toolCallId: 'a', content: 'done', isError: false },
    ];
    const repaired = repairToolPairs(messages);
    expect(repaired).toHaveLength(3);
    expect(repaired[2]?.role === 'tool' && repaired[2].toolCallId).toBe('b');
  });
});

describe('compactMessages', () => {
  const big = 'x'.repeat(5000);

  it('returns small conversations untouched', () => {
    const messages: LlmMessage[] = [{ role: 'user', text: 'hi' }];
    expect(compactMessages(messages, 1000)).toBe(messages);
  });

  it('truncates old tool output before dropping history', () => {
    const messages: LlmMessage[] = [{ role: 'user', text: 'task' }];
    for (let index = 0; index < 10; index += 1) {
      messages.push({
        role: 'assistant',
        text: '',
        toolCalls: [{ id: `c${index}`, name: 'bash', input: {} }],
      });
      messages.push({ role: 'tool', toolCallId: `c${index}`, content: big, isError: false });
    }
    const compacted = compactMessages(messages, 40_000);
    const first = compacted.find((message) => message.role === 'tool');
    expect(first?.role === 'tool' && first.content.length).toBeLessThan(2000);
    const last = compacted[compacted.length - 1];
    expect(last?.role === 'tool' && last.content).toBe(big);
  });

  it('drops old turns but never leaves orphaned tool results', () => {
    const messages: LlmMessage[] = [{ role: 'user', text: 'task' }];
    for (let index = 0; index < 40; index += 1) {
      messages.push({
        role: 'assistant',
        text: big,
        toolCalls: [{ id: `c${index}`, name: 'bash', input: {} }],
      });
      messages.push({ role: 'tool', toolCallId: `c${index}`, content: 'ok', isError: false });
    }
    const compacted = compactMessages(messages, 20_000);
    expect(compacted.length).toBeLessThan(messages.length);
    expect(compacted[0]).toEqual({ role: 'user', text: 'task' });
    expect(compacted[1]?.role).toBe('user');
    expect(compacted[2]?.role).toBe('assistant');
    const ids = new Set<string>();
    for (const message of compacted) {
      if (message.role === 'assistant') message.toolCalls.forEach((call) => ids.add(call.id));
      if (message.role === 'tool') expect(ids.has(message.toolCallId)).toBe(true);
    }
  });
});

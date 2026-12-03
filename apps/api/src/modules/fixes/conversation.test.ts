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

describe('eventsToMessages per agent', () => {
  const events: RunEvent[] = [
    { type: 'user', text: 'task prompt', author: 'openfix' },
    { type: 'assistant', text: 'delegating' },
    { type: 'tool_call', id: 'd', name: 'delegate', input: { task: 'edit a' } },
    { type: 'user', text: 'edit a', author: 'coordinator', agent: 'worker' },
    { type: 'assistant', text: 'editing', agent: 'worker' },
    { type: 'tool_call', id: 'w', name: 'write_file', input: {}, agent: 'worker' },
    { type: 'tool_result', id: 'w', output: 'ok', isError: false, agent: 'worker' },
    { type: 'tool_call', id: 'r', name: 'report', input: {}, agent: 'worker' },
    { type: 'tool_result', id: 'r', output: 'delivered', isError: false, agent: 'worker' },
    { type: 'tool_result', id: 'd', output: 'Worker report', isError: false },
    { type: 'usage', inputTokens: 1, outputTokens: 1, agent: 'worker' },
  ];

  it('gives the coordinator its own turns and the worker report, never the worker steps', () => {
    const messages = eventsToMessages(events, 'coordinator');
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool']);
    const call = messages[1];
    expect(call?.role === 'assistant' && call.toolCalls.map((entry) => entry.name)).toEqual([
      'delegate',
    ]);
  });

  it('gives the worker only the delegated task and its own steps', () => {
    const messages = eventsToMessages(events, 'worker');
    expect(messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
      'tool',
    ]);
    expect(messages[0]).toMatchObject({ role: 'user', text: 'edit a' });
  });

  it('treats events without an agent as coordinator events', () => {
    const legacy: RunEvent[] = [
      { type: 'user', text: 'fix it', author: 'openfix' },
      { type: 'assistant', text: 'ok' },
    ];
    expect(eventsToMessages(legacy, 'coordinator')).toHaveLength(2);
    expect(eventsToMessages(legacy, 'worker')).toHaveLength(0);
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

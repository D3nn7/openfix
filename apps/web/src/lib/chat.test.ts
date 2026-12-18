import type { RunEvent, RunEventRecord } from '@openfix/shared';
import { describe, expect, it } from 'vitest';
import { buildActivity, itemsOfAgent } from './activity';
import { buildChat, workingAgent } from './chat';
import { parseInline, parseMarkdown } from './markdown';

const records = (events: RunEvent[]): RunEventRecord[] =>
  events.map((event, index) => ({
    id: index + 1,
    runId: 'run',
    createdAt: '2026-01-01T00:00:00.000Z',
    event,
  }));

const crew: RunEvent[] = [
  { type: 'status', status: 'running' },
  { type: 'user', text: 'Fix lodash', author: 'openfix' },
  { type: 'assistant', text: 'I will delegate this.' },
  { type: 'tool_call', id: 'd1', name: 'delegate', input: { task: 'Bump lodash' } },
  { type: 'user', text: 'Bump lodash', author: 'coordinator', agent: 'worker' },
  { type: 'assistant', text: 'Editing', agent: 'worker' },
  {
    type: 'tool_call',
    id: 'w1',
    name: 'edit_file',
    input: { path: 'package.json' },
    agent: 'worker',
  },
  { type: 'tool_result', id: 'w1', output: 'ok', isError: false, agent: 'worker' },
  { type: 'tool_call', id: 'r1', name: 'report', input: { success: true }, agent: 'worker' },
  { type: 'tool_result', id: 'r1', output: 'Report delivered.', isError: false, agent: 'worker' },
  { type: 'tool_result', id: 'd1', output: 'Worker report (success):\nBumped it.', isError: false },
  { type: 'note', text: 'Sandbox openfix-x ready at main@abc' },
  { type: 'tool_call', id: 's1', name: 'show_changes', input: {} },
  { type: 'tool_call', id: 'rf', name: 'read_file', input: { path: 'package.json' } },
  { type: 'assistant', text: 'Looks good.' },
  { type: 'tool_call', id: 'f1', name: 'finish', input: { success: true, summary: 'All done.' } },
  { type: 'user', text: 'Thanks, also bump x', author: 'me@example.com' },
];

describe('buildChat', () => {
  it('folds the worker into one delegation card and keeps the coordinator talking', () => {
    const items = buildChat(records(crew));
    expect(items.map((item) => item.kind)).toEqual([
      'task',
      'coordinator',
      'delegation',
      'review',
      'coordinator',
      'operator',
    ]);
    const delegation = items[2];
    expect(delegation?.kind === 'delegation' && delegation).toMatchObject({
      task: 'Bump lodash',
      state: 'done',
      report: 'Bumped it.',
    });
    expect(delegation?.kind === 'delegation' && delegation.steps.map((s) => s.kind)).toEqual([
      'text',
      'tool',
    ]);
    const review = items[3];
    expect(review?.kind === 'review' && review.entries).toEqual(['changes', 'package.json']);
  });

  it('marks a delegation as running until the worker reports, and names who is working', () => {
    const items = buildChat(records(crew.slice(0, 6)));
    expect(items.find((item) => item.kind === 'delegation')).toMatchObject({ state: 'running' });
    expect(workingAgent(items)).toBe('worker');
    expect(workingAgent(buildChat(records(crew)))).toBe('coordinator');
  });

  it('recognises failed and paused workers', () => {
    const failed = buildChat(
      records([
        { type: 'tool_call', id: 'd', name: 'delegate', input: { task: 't' } },
        { type: 'tool_result', id: 'd', output: 'Worker report (failed):\nNo.', isError: true },
        { type: 'tool_call', id: 'e', name: 'delegate', input: { task: 'u' } },
        {
          type: 'tool_result',
          id: 'e',
          output: 'The worker was paused because the operator wrote a message.',
          isError: false,
        },
      ]),
    );
    expect(failed.map((item) => item.kind === 'delegation' && item.state)).toEqual([
      'failed',
      'paused',
    ]);
  });

  it('hides platform nudges and quiet status changes, keeps meaningful ones', () => {
    const items = buildChat(
      records([
        { type: 'status', status: 'queued', message: 'Queued (manual)' },
        { type: 'status', status: 'provisioning', message: 'Preparing sandbox' },
        { type: 'user', text: 'task', author: 'openfix' },
        { type: 'user', text: 'call finish', author: 'openfix', agent: 'coordinator' },
        { type: 'status', status: 'waiting', message: 'Waiting for your answer' },
        { type: 'error', message: 'boom' },
      ]),
    );
    expect(items.map((item) => item.kind)).toEqual(['task', 'error']);
  });

  it('leaves the final summary to the result card', () => {
    const items = buildChat(
      records([
        { type: 'tool_call', id: 'f', name: 'finish', input: { success: true, summary: 'Done.' } },
      ]),
    );
    expect(items).toEqual([]);
  });
});

describe('itemsOfAgent', () => {
  it('splits the log per agent and keeps run level items with the coordinator', () => {
    const activity = buildActivity(records(crew));
    const worker = itemsOfAgent(activity, 'worker');
    expect(worker.every((item) => 'agent' in item && item.agent === 'worker')).toBe(true);
    expect(worker.some((item) => item.kind === 'user' && item.author === 'coordinator')).toBe(true);
    const coordinator = itemsOfAgent(activity, 'coordinator');
    expect(coordinator.some((item) => item.kind === 'status')).toBe(true);
    expect(coordinator.some((item) => 'agent' in item && item.agent === 'worker')).toBe(false);
  });
});

describe('markdown', () => {
  it('parses paragraphs, lists, headings and fenced code', () => {
    const blocks = parseMarkdown(
      '## Plan\nFirst `a` then **b**\n\n- one\n- two\n\n1. x\n2. y\n\n```ts\nconst a = 1;\n```',
    );
    expect(blocks.map((block) => block.type)).toEqual([
      'heading',
      'paragraph',
      'list',
      'list',
      'code',
    ]);
    expect(blocks[2]).toMatchObject({ ordered: false });
    expect(blocks[3]).toMatchObject({ ordered: true });
    expect(blocks[4]).toMatchObject({ text: 'const a = 1;' });
  });

  it('only turns http(s) links into links and never produces html', () => {
    expect(parseInline('[ok](https://example.com) [bad](javascript:alert(1))')).toEqual([
      { type: 'link', text: 'ok', href: 'https://example.com' },
      { type: 'text', text: ' [bad](javascript:alert(1))' },
    ]);
    expect(parseInline('<img src=x onerror=alert(1)>')).toEqual([
      { type: 'text', text: '<img src=x onerror=alert(1)>' },
    ]);
  });
});

describe('platform notes and readiness in the chat', () => {
  it('keeps deployment-context notes and the readiness report out of the conversation', () => {
    const chat = buildChat(
      records([
        { type: 'note', text: 'Deployment context written to /openfix/context/deployment.md' },
        { type: 'note', text: 'Deployment context unavailable: Coolify is not reachable' },
        { type: 'readiness', items: [{ check: 'Tests', status: 'pass', note: '' }] },
        { type: 'note', text: 'Something an operator should read' },
      ]),
    );
    expect(chat.map((item) => item.kind)).toEqual(['note']);
  });
});

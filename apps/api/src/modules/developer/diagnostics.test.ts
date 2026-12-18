import type { RunEvent } from '@openfix/shared';
import { describe, expect, it } from 'vitest';
import { diagnose } from './diagnostics';

const call = (
  id: string,
  name: string,
  input: Record<string, unknown> = {},
  agent?: 'worker',
): RunEvent => ({
  type: 'tool_call',
  id,
  name,
  input,
  ...(agent ? { agent } : {}),
});
const result = (id: string, output: string, isError = false): RunEvent => ({
  type: 'tool_result',
  id,
  output,
  isError,
});

const base = {
  kind: 'run' as const,
  status: 'completed',
  error: null,
  startedAt: '2026-01-01T10:00:00.000Z',
  finishedAt: '2026-01-01T10:05:30.000Z',
};

describe('diagnose', () => {
  it('counts steps, tools, tokens, delegations and operator messages', () => {
    const events: RunEvent[] = [
      { type: 'user', text: 'task', author: 'openfix' },
      { type: 'assistant', text: 'plan' },
      call('1', 'delegate'),
      { type: 'user', text: 'do it', author: 'coordinator', agent: 'worker' },
      { type: 'assistant', text: 'ok', agent: 'worker' },
      call('2', 'bash', { command: 'ls' }, 'worker'),
      result('2', 'a b'),
      { type: 'assistant', text: 'again', agent: 'worker' },
      { type: 'user', text: 'why?', author: 'admin@example.com' },
      { type: 'usage', inputTokens: 100, outputTokens: 20 },
      { type: 'usage', inputTokens: 50, outputTokens: 5, agent: 'worker' },
      { type: 'readiness', items: [] },
    ];
    const diagnostics = diagnose({ ...base, events });
    expect(diagnostics.steps).toEqual({ coordinator: 1, worker: 2 });
    expect(diagnostics.toolCalls).toEqual({
      total: 2,
      byName: { delegate: 1, bash: 1 },
      errors: 0,
      errorsByName: {},
    });
    expect(diagnostics.tokens).toEqual({ input: 150, output: 25 });
    expect(diagnostics.delegations).toBe(1);
    expect(diagnostics.operatorMessages).toBe(1);
    expect(diagnostics.durationSeconds).toBe(330);
    expect(diagnostics.flags).toEqual([]);
  });

  it('flags a high tool error rate and repeated errors, attributed to the tool', () => {
    const events: RunEvent[] = [];
    for (let index = 0; index < 4; index += 1) {
      events.push(call(`b${index}`, 'bash', { command: 'npm ci' }));
      events.push(result(`b${index}`, 'npm ERR! peer dep conflict', true));
    }
    events.push(call('r', 'read_file'), result('r', 'ok'));
    const diagnostics = diagnose({ ...base, events });
    expect(diagnostics.toolCalls.errorsByName).toEqual({ bash: 4 });
    const codes = diagnostics.flags.map((flag) => flag.code);
    expect(codes).toContain('tool_error_rate');
    expect(codes).toContain('repeated_tool_error');
    expect(codes).toContain('repeated_command');
    expect(diagnostics.flags.find((flag) => flag.code === 'tool_error_rate')?.message).toBe(
      '4 of 5 tool calls failed (80%)',
    );
  });

  it('flags failures, the step limit, long runs and missing readiness reports', () => {
    const failed = diagnose({
      ...base,
      status: 'failed',
      error: 'Step limit reached. Send a message to let the agent continue.',
      finishedAt: '2026-01-01T10:40:00.000Z',
      events: [],
    });
    expect(failed.flags.map((flag) => flag.code)).toEqual(['failed', 'step_limit', 'long_running']);

    const noReport = diagnose({ ...base, events: [{ type: 'assistant', text: 'done' }] });
    expect(noReport.flags.map((flag) => flag.code)).toEqual(['no_readiness']);
  });

  it('knows analyses: no transcript and no conclusion', () => {
    const withoutTranscript = diagnose({
      kind: 'analysis',
      status: 'completed',
      error: null,
      startedAt: null,
      finishedAt: null,
      events: [],
      hasTranscript: false,
    });
    expect(withoutTranscript.durationSeconds).toBeNull();
    expect(withoutTranscript.flags.map((flag) => flag.code)).toEqual(['no_transcript']);

    const noResult = diagnose({
      kind: 'analysis',
      status: 'failed',
      error: 'The analysis ended without a result',
      startedAt: null,
      finishedAt: null,
      events: [],
      hasTranscript: true,
    });
    expect(noResult.flags.map((flag) => flag.code)).toEqual(['failed', 'no_conclusion']);
  });

  it('appends flags the caller worked out', () => {
    const diagnostics = diagnose({
      ...base,
      events: [{ type: 'readiness', items: [] }],
      extraFlags: [{ code: 'analysis_overoptimistic', severity: 'warn', message: 'x' }],
    });
    expect(diagnostics.flags.map((flag) => flag.code)).toEqual(['analysis_overoptimistic']);
  });
});

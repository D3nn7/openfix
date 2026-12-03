import type { RunEventRecord } from '@openfix/shared';
import { describe, expect, it } from 'vitest';
import { buildActivity, toolSummary } from './activity';
import { parsePatch } from './diff';
import { formatCompact, formatDuration, joinPath, parentPath, relativeTime } from './format';
import { validate } from './validate';
import { scheduleSchema } from '@openfix/shared';

const record = (id: number, event: RunEventRecord['event']): RunEventRecord => ({
  id,
  runId: 'r',
  createdAt: '2026-01-01T00:00:00Z',
  event,
});

describe('relativeTime', () => {
  const now = new Date('2026-03-01T12:00:00Z').getTime();
  it('formats past and future values', () => {
    expect(relativeTime('2026-03-01T11:59:50Z', now)).toBe('just now');
    expect(relativeTime('2026-03-01T11:30:00Z', now)).toBe('30m ago');
    expect(relativeTime('2026-03-01T06:00:00Z', now)).toBe('6h ago');
    expect(relativeTime('2026-02-26T12:00:00Z', now)).toBe('3d ago');
    expect(relativeTime('2026-03-02T12:00:00Z', now)).toBe('in 1d');
  });
  it('handles missing and invalid input', () => {
    expect(relativeTime(null, now)).toBe('never');
    expect(relativeTime('nonsense', now)).toBe('unknown');
  });
});

describe('format helpers', () => {
  it('formats durations and counts', () => {
    expect(formatDuration(42_000)).toBe('42s');
    expect(formatDuration(80_000)).toBe('1m 20s');
    expect(formatDuration(3_900_000)).toBe('1h 5m');
    expect(formatCompact(999)).toBe('999');
    expect(formatCompact(1500)).toBe('1.5k');
    expect(formatCompact(12_300)).toBe('12k');
    expect(formatCompact(2_400_000)).toBe('2.4M');
  });
  it('joins and splits sandbox paths', () => {
    expect(joinPath('/workspace', 'src')).toBe('/workspace/src');
    expect(joinPath('/workspace/', 'src')).toBe('/workspace/src');
    expect(parentPath('/workspace/src/lib')).toBe('/workspace/src');
    expect(parentPath('/workspace')).toBe('/');
  });
});

describe('buildActivity', () => {
  it('pairs tool results with their calls and drops usage events', () => {
    const items = buildActivity([
      record(1, { type: 'status', status: 'running' }),
      record(2, { type: 'assistant', text: 'hello' }),
      record(3, { type: 'tool_call', id: 'x', name: 'bash', input: { command: 'ls' } }),
      record(4, { type: 'usage', inputTokens: 1, outputTokens: 1 }),
      record(5, { type: 'tool_result', id: 'x', output: 'a\nb', isError: false }),
      record(6, { type: 'tool_call', id: 'y', name: 'bash', input: { command: 'pwd' } }),
    ]);
    expect(items.map((item) => item.kind)).toEqual(['status', 'assistant', 'tool', 'tool']);
    const [, , first, second] = items;
    expect(first?.kind === 'tool' && first.result).toEqual({ output: 'a\nb', isError: false });
    expect(second?.kind === 'tool' && second.result).toBeNull();
  });

  it('summarises tool input', () => {
    expect(toolSummary('bash', { command: 'npm test' })).toBe('npm test');
    expect(toolSummary('edit_file', { path: 'a.ts' })).toBe('a.ts');
    expect(toolSummary('list_files', {})).toBe('.');
    expect(toolSummary('finish', { success: false })).toBe('unsuccessful');
    expect(toolSummary('custom', { a: 1, b: 2 })).toBe('a, b');
  });
});

describe('parsePatch', () => {
  const patch = [
    'diff --git a/a.txt b/a.txt',
    'index 111..222 100644',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -1,2 +1,2 @@',
    ' keep',
    '-old',
    '+new',
    '',
  ].join('\n');

  it('classifies headers, hunks and changes', () => {
    expect(parsePatch(patch).map((line) => line.kind)).toEqual([
      'file',
      'meta',
      'meta',
      'meta',
      'hunk',
      'ctx',
      'del',
      'add',
    ]);
  });

  it('does not treat file markers as additions or deletions', () => {
    const kinds = parsePatch(patch).filter((line) => line.kind === 'add' || line.kind === 'del');
    expect(kinds).toHaveLength(2);
  });

  it('treats a changed line starting with dashes inside a hunk as a deletion', () => {
    const lines = parsePatch(
      'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n--- removed\n+++ added',
    );
    expect(lines.slice(-2).map((line) => line.kind)).toEqual(['del', 'add']);
  });
});

describe('validate', () => {
  it('returns data or the first error per field', () => {
    expect(
      validate(scheduleSchema, { healthIntervalMinutes: 5, securityIntervalMinutes: 60 }).data,
    ).toEqual({
      healthIntervalMinutes: 5,
      securityIntervalMinutes: 60,
    });
    const failed = validate(scheduleSchema, {
      healthIntervalMinutes: 0,
      securityIntervalMinutes: 1,
    });
    expect(Object.keys(failed.errors ?? {})).toEqual([
      'healthIntervalMinutes',
      'securityIntervalMinutes',
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { chatLockReason, firstLine, matchesFilter, needsYou, runResult } from './run';

describe('run filters', () => {
  it('separates what needs a person from active and finished runs', () => {
    expect(needsYou({ status: 'waiting' })).toBe(true);
    expect(needsYou({ status: 'awaiting_approval' })).toBe(true);
    expect(needsYou({ status: 'running' })).toBe(false);
    expect(matchesFilter({ status: 'running' }, 'active')).toBe(true);
    expect(matchesFilter({ status: 'waiting' }, 'active')).toBe(false);
    expect(matchesFilter({ status: 'completed' }, 'finished')).toBe(true);
    expect(matchesFilter({ status: 'waiting' }, 'finished')).toBe(false);
    expect(matchesFilter({ status: 'merged' }, 'all')).toBe(true);
  });
});

describe('run result text', () => {
  it('uses the first meaningful line of a Markdown summary', () => {
    expect(firstLine('## Summary\n\n- Bumped lodash to 4.17.21\n- More')).toBe('Summary');
    expect(firstLine('\n\n1. Bumped lodash')).toBe('Bumped lodash');
    expect(firstLine('x'.repeat(200), 10)).toBe('xxxxxxxxx…');
  });

  it('shows the error for failed runs and the summary otherwise', () => {
    expect(runResult({ status: 'failed', summary: 'ok', error: 'Tests failed' })).toBe(
      'Tests failed',
    );
    expect(runResult({ status: 'completed', summary: 'Fixed it', error: null })).toBe('Fixed it');
    expect(runResult({ status: 'queued', summary: null, error: null })).toBeNull();
  });
});

describe('chatLockReason', () => {
  const sandbox = (state: 'none' | 'active' | 'destroyed') => ({
    state,
    name: null,
    expiresAt: null,
  });

  it('keeps the chat open while the run works or the sandbox lives', () => {
    expect(chatLockReason({ status: 'running', sandbox: sandbox('none') })).toBeNull();
    expect(chatLockReason({ status: 'waiting', sandbox: sandbox('active') })).toBeNull();
    expect(chatLockReason({ status: 'completed', sandbox: sandbox('active') })).toBeNull();
  });

  it('locks it once the pull request is merged or closed, the run is cancelled or the sandbox is gone', () => {
    expect(chatLockReason({ status: 'merged', sandbox: sandbox('active') })).toMatch(/merged/);
    expect(chatLockReason({ status: 'closed', sandbox: sandbox('active') })).toMatch(/closed/);
    expect(chatLockReason({ status: 'cancelled', sandbox: sandbox('active') })).toMatch(
      /cancelled/,
    );
    expect(chatLockReason({ status: 'completed', sandbox: sandbox('destroyed') })).toMatch(
      /sandbox/,
    );
  });
});

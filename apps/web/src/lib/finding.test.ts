import { describe, expect, it } from 'vitest';
import type { Finding } from '@openfix/shared';
import {
  bulkMessage,
  canReopen,
  canSelect,
  canTriage,
  detailString,
  formatEpss,
  groupByResource,
  muteLabel,
  safeHttpUrl,
} from './finding';

describe('finding helpers', () => {
  it('formats EPSS as fraction or percent', () => {
    expect(formatEpss(0.0342)).toBe('3.4%');
    expect(formatEpss(0.5)).toBe('50%');
    expect(formatEpss(12)).toBe('12%');
  });

  it('only accepts http(s) urls', () => {
    expect(safeHttpUrl('https://example.com/x')).toBe('https://example.com/x');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });

  it('reads string details defensively', () => {
    expect(detailString({ a: 'x', b: 3, c: '' }, 'a')).toBe('x');
    expect(detailString({ a: 'x', b: 3, c: '' }, 'b')).toBeNull();
    expect(detailString({ a: 'x', b: 3, c: '' }, 'c')).toBeNull();
  });
});

const withStatus = (status: Finding['status']): Finding => ({ status }) as Finding;

describe('bulk finding helpers', () => {
  it('knows which findings take which action', () => {
    expect([canTriage, canReopen, canSelect].map((check) => check(withStatus('open')))).toEqual([
      true,
      false,
      true,
    ]);
    expect([canTriage, canReopen, canSelect].map((check) => check(withStatus('muted')))).toEqual([
      true,
      true,
      true,
    ]);
    expect([canTriage, canReopen, canSelect].map((check) => check(withStatus('ignored')))).toEqual([
      false,
      true,
      true,
    ]);
    expect([canTriage, canReopen, canSelect].map((check) => check(withStatus('resolved')))).toEqual(
      [false, false, false],
    );
  });

  it('labels mute durations', () => {
    expect(muteLabel(1)).toBe('1 day');
    expect(muteLabel(30)).toBe('30 days');
  });

  it('words the result of a bulk action', () => {
    const ids = ['a'];
    expect(bulkMessage({ action: 'ignore', ids }, { updated: 1, skipped: 0 })).toBe(
      'Ignored 1 finding',
    );
    expect(bulkMessage({ action: 'mute', ids, days: 7 }, { updated: 3, skipped: 0 })).toBe(
      'Muted 3 findings for 7 days',
    );
    expect(bulkMessage({ action: 'reopen', ids }, { updated: 2, skipped: 1 })).toBe(
      'Reopened 2 findings (1 skipped)',
    );
    expect(bulkMessage({ action: 'ignore', ids }, { updated: 0, skipped: 1 })).toBe(
      'Nothing changed',
    );
  });
});

describe('groupByResource', () => {
  it('keeps the first-seen order of applications and of their findings', () => {
    const f = (id: string, resourceId: string) => ({ id, resourceId }) as Finding;
    const groups = groupByResource([f('1', 'a'), f('2', 'b'), f('3', 'a')]);
    expect([...groups.keys()]).toEqual(['a', 'b']);
    expect(groups.get('a')?.map((finding) => finding.id)).toEqual(['1', '3']);
  });
});

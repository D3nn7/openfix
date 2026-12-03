import { describe, expect, it } from 'vitest';
import { detailString, formatEpss, safeHttpUrl } from './finding';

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

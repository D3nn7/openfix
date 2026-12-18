import { describe, expect, it } from 'vitest';
import { filenameFrom } from './client';

describe('filenameFrom', () => {
  it('reads a quoted file name', () => {
    expect(
      filenameFrom('attachment; filename="openfix-run-ab12cd34-20260101-101500.md"', 'x.json'),
    ).toBe('openfix-run-ab12cd34-20260101-101500.md');
  });

  it('falls back without a header or file name', () => {
    expect(filenameFrom(null, 'fallback.json')).toBe('fallback.json');
    expect(filenameFrom('attachment', 'fallback.json')).toBe('fallback.json');
  });

  it('never returns a path', () => {
    expect(filenameFrom('attachment; filename="../../etc/passwd"', 'fallback.json')).toBe('passwd');
  });
});

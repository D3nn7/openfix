import { describe, expect, it } from 'vitest';
import { sameJson } from './json';

describe('sameJson', () => {
  it('ignores the order of keys, also in nested values', () => {
    expect(
      sameJson(
        { a: 1, b: { c: [1, { x: 1, y: 2 }], d: null } },
        { b: { d: null, c: [1, { y: 2, x: 1 }] }, a: 1 },
      ),
    ).toBe(true);
  });

  it('keeps the order of arrays and tells values apart', () => {
    expect(sameJson([1, 2], [2, 1])).toBe(false);
    expect(sameJson({ a: 1 }, { a: '1' })).toBe(false);
    expect(sameJson({ a: null }, { a: 0 })).toBe(false);
    expect(sameJson({ a: 1 }, { a: 1, b: null })).toBe(false);
  });

  it('treats a missing key like undefined, as JSON does', () => {
    expect(sameJson({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameJson(undefined, null)).toBe(true);
  });
});

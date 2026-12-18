import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useDirty } from './useDirty';

describe('useDirty', () => {
  it('is clean until the value changes and clean again after commit', () => {
    const { result, rerender } = renderHook(({ value }) => useDirty(value), {
      initialProps: { value: { a: 1 } },
    });
    expect(result.current.dirty).toBe(false);
    rerender({ value: { a: 2 } });
    expect(result.current.dirty).toBe(true);
    act(() => result.current.commit());
    expect(result.current.dirty).toBe(false);
  });

  it('commits an explicit end state', () => {
    const { result, rerender } = renderHook(({ value }) => useDirty(value), {
      initialProps: { value: { key: '' } },
    });
    rerender({ value: { key: 'secret' } });
    act(() => result.current.commit({ key: '' }));
    expect(result.current.dirty).toBe(true);
    rerender({ value: { key: '' } });
    expect(result.current.dirty).toBe(false);
  });
});

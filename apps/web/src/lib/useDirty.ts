import { useState } from 'react';

/**
 * Tells whether a form differs from what was last saved. Call `commit` after a successful save so
 * the saved state becomes the new baseline. Pass the state the form ends up in when it differs
 * from the current one, for example after clearing a secret field.
 */
export function useDirty(value: unknown): { dirty: boolean; commit: (next?: unknown) => void } {
  const current = JSON.stringify(value);
  const [baseline, setBaseline] = useState(current);
  return {
    dirty: current !== baseline,
    commit: (next?: unknown) => setBaseline(next === undefined ? current : JSON.stringify(next)),
  };
}

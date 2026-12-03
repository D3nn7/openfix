import { describe, expect, it } from 'vitest';
import { compareSeverityDesc, meetsSeverity } from './severity';

describe('severity', () => {
  it('orders critical above high', () => {
    expect(compareSeverityDesc('critical', 'high')).toBeLessThan(0);
    expect(
      ['low', 'critical', 'medium'].sort((a, b) => compareSeverityDesc(a as never, b as never)),
    ).toEqual(['critical', 'medium', 'low']);
  });

  it('checks minimum severity', () => {
    expect(meetsSeverity('high', 'high')).toBe(true);
    expect(meetsSeverity('medium', 'high')).toBe(false);
    expect(meetsSeverity('critical', 'low')).toBe(true);
  });
});

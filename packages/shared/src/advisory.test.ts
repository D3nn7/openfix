import { describe, expect, it } from 'vitest';
import { advisoryIdOf, vulnerabilityReferences } from './advisory';

describe('vulnerabilityReferences', () => {
  it('builds NVD, CVE.org and OSV links for a CVE and its GHSA alias', () => {
    const urls = vulnerabilityReferences({
      vulnerabilityId: 'CVE-2024-4068',
      aliases: ['GHSA-grv7-fg5c-xmjg'],
      advisoryUrl: 'https://example.com/adv',
    }).map((reference) => reference.url);
    expect(urls).toEqual([
      'https://nvd.nist.gov/vuln/detail/CVE-2024-4068',
      'https://www.cve.org/CVERecord?id=CVE-2024-4068',
      'https://osv.dev/vulnerability/CVE-2024-4068',
      'https://github.com/advisories/GHSA-grv7-fg5c-xmjg',
      'https://osv.dev/vulnerability/GHSA-grv7-fg5c-xmjg',
      'https://example.com/adv',
    ]);
  });

  it('ignores unsafe identifiers and non-http advisory urls', () => {
    expect(advisoryIdOf({ vulnerabilityId: '../x' })).toBeNull();
    expect(
      vulnerabilityReferences({
        vulnerabilityId: 'CVE-2024-1',
        advisoryUrl: 'javascript:alert(1)',
      }).some((reference) => reference.url.startsWith('javascript:')),
    ).toBe(false);
    expect(vulnerabilityReferences({})).toEqual([]);
  });
});

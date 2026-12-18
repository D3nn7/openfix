import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Advisory } from '@openfix/shared';
import { createTestApp, type TestApp } from '../../test/app';
import { seedVulnerability } from '../../test/fixtures';
import type { AdvisoryLookup } from './advisory.service';
import { OsvAdvisoryLookup } from './advisory.service';

class FakeLookup implements AdvisoryLookup {
  calls: string[] = [];
  result: Advisory | null = {
    id: 'CVE-2024-1',
    summary: 'Prototype pollution',
    details: null,
    aliases: ['GHSA-aaaa-bbbb-cccc'],
    published: '2024-01-01T00:00:00Z',
    modified: null,
    severities: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N' }],
    fixedVersions: ['4.17.21'],
    references: [{ label: 'ADVISORY', url: 'https://example.com/advisory' }],
  };
  fail = false;
  lookup(id: string): Promise<Advisory | null> {
    this.calls.push(id);
    if (this.fail) return Promise.reject(new Error('osv down'));
    return Promise.resolve(this.result);
  }
}

describe('advisory endpoint', () => {
  let ctx: TestApp;
  let lookup: FakeLookup;

  beforeEach(async () => {
    lookup = new FakeLookup();
    ctx = await createTestApp({ deps: { advisoryLookup: lookup } });
    await ctx.login();
  });

  afterEach(async () => {
    await ctx.close();
  });

  const get = (id: string) =>
    ctx.app.inject({
      method: 'GET',
      url: `/api/findings/${id}/advisory`,
      headers: { cookie: ctx.cookie },
    });

  it('returns the advisory for a vulnerability and caches it', async () => {
    const { findingId } = await seedVulnerability(ctx, 'acme/shop', {
      vulnerabilityId: 'CVE-2024-1',
    });
    const first = await get(findingId);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ id: 'CVE-2024-1', fixedVersions: ['4.17.21'] });
    await get(findingId);
    expect(lookup.calls).toEqual(['CVE-2024-1']);
  });

  it('returns null without an identifier and skips the lookup', async () => {
    const { findingId } = await seedVulnerability(ctx);
    expect((await get(findingId)).json()).toBeNull();
    expect(lookup.calls).toEqual([]);
  });

  it('degrades to null when the upstream is down', async () => {
    const { findingId } = await seedVulnerability(ctx, 'acme/shop', {
      vulnerabilityId: 'CVE-2024-1',
    });
    lookup.fail = true;
    const response = await get(findingId);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toBeNull();
  });
});

describe('OsvAdvisoryLookup', () => {
  const osv = {
    id: 'GHSA-aaaa-bbbb-cccc',
    summary: 'Bad',
    aliases: ['CVE-2024-1'],
    affected: [{ ranges: [{ events: [{ introduced: '0' }, { fixed: '1.2.3' }] }] }],
    references: [
      { type: 'WEB', url: 'https://example.com/a' },
      { type: 'WEB', url: 'javascript:alert(1)' },
    ],
  };

  it('maps the OSV record and drops non-http references', async () => {
    const calls: string[] = [];
    const lookup = new OsvAdvisoryLookup((async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify(osv), { status: 200 });
    }) as typeof fetch);
    const result = await lookup.lookup('GHSA-aaaa-bbbb-cccc');
    expect(calls).toEqual(['https://api.osv.dev/v1/vulns/GHSA-aaaa-bbbb-cccc']);
    expect(result?.fixedVersions).toEqual(['1.2.3']);
    expect(result?.references).toEqual([{ label: 'WEB', url: 'https://example.com/a' }]);
  });

  it('returns null for 404 and refuses odd identifiers without calling out', async () => {
    let called = 0;
    const lookup = new OsvAdvisoryLookup((async () => {
      called += 1;
      return new Response('{}', { status: 404 });
    }) as typeof fetch);
    expect(await lookup.lookup('CVE-2099-1')).toBeNull();
    expect(await lookup.lookup('../etc/passwd')).toBeNull();
    expect(called).toBe(1);
  });
});

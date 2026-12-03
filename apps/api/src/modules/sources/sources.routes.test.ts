import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test/app';
import type { IssueSource, SourceSnapshot } from './source';

const snapshot: SourceSnapshot = {
  scope: 'security',
  resources: [
    {
      externalId: 'shop',
      kind: 'application',
      name: 'Shop',
      repoFullName: 'acme/shop',
      gitBranch: 'main',
    },
    { externalId: 'proxy', kind: 'application', name: 'Third-party proxy' },
  ],
  resourcesComplete: true,
  findings: [
    {
      resourceExternalId: 'proxy',
      kind: 'vulnerability',
      fingerprint: 'vulnerability:proxy:CVE-9',
      severity: 'critical',
      title: 'CVE-9 in openssl',
      summary: 'update',
      details: {},
    },
  ],
  coverage: { vulnerability: ['shop', 'proxy'] },
  warnings: [],
};

describe('source, resource and finding routes', () => {
  let ctx: TestApp;

  beforeEach(async () => {
    ctx = await createTestApp({
      deps: {
        sourceFactories: {
          coolify: (credentials): IssueSource => ({
            type: 'coolify',
            testConnection: async () => {
              if (credentials.token === 'bad') throw new Error('Unauthenticated');
              return { version: '4.0.0', resourceCount: 2 };
            },
            collect: async () => snapshot,
          }),
        },
      },
    });
    await ctx.login();
  });

  afterEach(async () => {
    await ctx.close();
  });

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    ctx.app.inject({
      method,
      url,
      headers: { cookie: ctx.cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  const createSource = async () =>
    (
      await call('POST', '/api/sources', {
        type: 'coolify',
        name: 'Prod',
        baseUrl: 'https://coolify.example.com/',
        token: 'secret-token',
      })
    ).json();

  const checkNow = async (sourceId: string): Promise<void> => {
    await ctx.container.checks.run(sourceId, 'security');
  };

  it('stores sources without exposing the token', async () => {
    const created = await createSource();
    expect(created).toMatchObject({ name: 'Prod', baseUrl: 'https://coolify.example.com' });
    expect(JSON.stringify(created)).not.toContain('secret-token');
    expect(JSON.stringify((await call('GET', '/api/sources')).json())).not.toContain(
      'secret-token',
    );
  });

  it('rejects unavailable source types and bad urls', async () => {
    const unavailable = await call('POST', '/api/sources', {
      type: 'sonarcloud',
      name: 'x',
      baseUrl: 'https://sonarcloud.io',
      token: 't',
    });
    expect(unavailable.statusCode).toBe(400);
    const badUrl = await call('POST', '/api/sources', {
      type: 'coolify',
      name: 'x',
      baseUrl: 'ftp://nope',
      token: 't',
    });
    expect(badUrl.statusCode).toBe(400);
  });

  it('tests a connection before saving and reports failures as data', async () => {
    const ok = await call('POST', '/api/sources/test', {
      type: 'coolify',
      baseUrl: 'https://coolify.example.com',
      token: 'good',
    });
    expect(ok.json()).toMatchObject({ ok: true, version: '4.0.0', resourceCount: 2 });
    const failed = await call('POST', '/api/sources/test', {
      type: 'coolify',
      baseUrl: 'https://coolify.example.com',
      token: 'bad',
    });
    expect(failed.statusCode).toBe(200);
    expect(failed.json().ok).toBe(false);
  });

  it('queues a check, then lists resources with fixability', async () => {
    const source = await createSource();
    expect((await call('POST', `/api/sources/${source.id}/check`)).statusCode).toBe(202);
    await checkNow(source.id);

    const resources = (await call('GET', '/api/resources')).json() as Array<{
      name: string;
      fixable: boolean;
      fixableReason: string | null;
      openFindings: number;
    }>;
    const shop = resources.find((resource) => resource.name === 'Shop');
    const proxy = resources.find((resource) => resource.name === 'Third-party proxy');
    expect(shop).toMatchObject({ fixable: false, fixableReason: 'GitHub App is not configured' });
    expect(proxy).toMatchObject({ fixableReason: 'No GitHub repository linked', openFindings: 1 });
  });

  it('excludes a resource and filters findings', async () => {
    const source = await createSource();
    await checkNow(source.id);
    const proxy = (
      (await call('GET', '/api/resources')).json() as Array<{ id: string; name: string }>
    ).find((resource) => resource.name === 'Third-party proxy');

    const excluded = await call('PATCH', `/api/resources/${proxy?.id}`, {
      excluded: true,
      excludeReason: 'vendor managed',
    });
    expect(excluded.json()).toMatchObject({
      excluded: true,
      excludeReason: 'vendor managed',
      fixableReason: 'Excluded from fixes',
    });

    const open = (await call('GET', '/api/findings?status=open')).json();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ severity: 'critical', resourceName: 'Third-party proxy' });
  });

  it('ignores and reopens findings', async () => {
    const source = await createSource();
    await checkNow(source.id);
    const [finding] = (await call('GET', '/api/findings')).json() as Array<{ id: string }>;
    expect((await call('POST', `/api/findings/${finding?.id}/ignore`)).json().status).toBe(
      'ignored',
    );
    expect((await call('GET', '/api/findings?status=open')).json()).toHaveLength(0);
    expect((await call('POST', `/api/findings/${finding?.id}/reopen`)).json().status).toBe('open');
  });

  it('updates and deletes a source, returning 404 for unknown ids', async () => {
    const source = await createSource();
    const renamed = await call('PATCH', `/api/sources/${source.id}`, { name: 'Renamed' });
    expect(renamed.json().name).toBe('Renamed');
    expect((await call('DELETE', `/api/sources/${source.id}`)).statusCode).toBe(200);
    expect((await call('GET', '/api/sources')).json()).toEqual([]);
    expect((await call('DELETE', `/api/sources/${source.id}`)).statusCode).toBe(404);
    expect(
      (await call('GET', '/api/findings/6f1c1c1e-86a3-4c0e-9d3a-0f4b2f1c9a11')).statusCode,
    ).toBe(404);
  });
});

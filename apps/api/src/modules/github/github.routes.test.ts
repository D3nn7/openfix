import { createVerify, generateKeyPairSync } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settings } from '../../platform/db/schema';
import { createTestApp, type TestApp } from '../../test/app';
import { createFakeFetch, type FakeFetch } from '../../test/fake-fetch';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

describe('github app', () => {
  let ctx: TestApp;
  let fake: FakeFetch;
  let openPulls: Array<{ html_url: string; number: number }>;

  beforeEach(async () => {
    openPulls = [];
    fake = createFakeFetch({
      'POST /app-manifests/the-code/conversions': {
        id: 42,
        slug: 'openfix-abc',
        name: 'OpenFix abc',
        html_url: 'https://github.com/apps/openfix-abc',
        pem,
        client_id: 'client',
        client_secret: 'client-secret',
        webhook_secret: 'hook',
      },
      'GET /app/installations': [
        {
          id: 11,
          account: { login: 'acme' },
          repository_selection: 'selected',
          html_url: 'https://github.com/settings/installations/11',
        },
      ],
      'POST /app/installations/11/access_tokens': () => ({
        token: 'ghs_installation',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      }),
      'GET /installation/repositories': { repositories: [{ full_name: 'Acme/Shop' }] },
      'GET /repos/Acme/Shop': { full_name: 'Acme/Shop', default_branch: 'develop' },
      'GET /repos/Acme/Shop/pulls': () => openPulls,
      'POST /repos/Acme/Shop/pulls': {
        html_url: 'https://github.com/Acme/Shop/pull/3',
        number: 3,
      },
      'POST /repos/Acme/Shop/issues/3/comments': {},
    });
    ctx = await createTestApp({ fetch: fake.fetch });
    await ctx.login();
  });

  afterEach(async () => {
    await ctx.close();
  });

  const call = (method: 'GET' | 'POST' | 'DELETE', url: string) =>
    ctx.app.inject({ method, url, headers: { cookie: ctx.cookie } });

  const connect = async (): Promise<void> => {
    const { state } = (await call('POST', '/api/github/manifest')).json();
    const response = await call('GET', `/api/github/callback?code=the-code&state=${state}`);
    expect(response.statusCode).toBe(302);
  };

  it('starts unconfigured', async () => {
    expect((await call('GET', '/api/github/status')).json()).toMatchObject({
      configured: false,
      installations: [],
    });
  });

  it('builds a manifest for this installation', async () => {
    const result = (await call('POST', '/api/github/manifest')).json();
    expect(result.postUrl).toContain('https://github.com/settings/apps/new?state=');
    const manifest = JSON.parse(result.manifest);
    expect(manifest.redirect_url).toBe('http://localhost:8080/api/github/callback');
    expect(manifest.default_permissions).toEqual({
      contents: 'write',
      pull_requests: 'write',
      metadata: 'read',
    });
    expect(manifest.public).toBe(false);
  });

  it('rejects callbacks with a wrong state and consumes the stored one', async () => {
    const { state } = (await call('POST', '/api/github/manifest')).json();
    expect((await call('GET', '/api/github/callback?code=the-code&state=wrong')).statusCode).toBe(
      400,
    );
    expect(
      (await call('GET', `/api/github/callback?code=the-code&state=${state}`)).statusCode,
    ).toBe(400);
    expect(fake.requests.filter((request) => request.url.includes('conversions'))).toHaveLength(0);
  });

  it('stores the app after the manifest flow without exposing credentials', async () => {
    await connect();
    const status = (await call('GET', '/api/github/status')).json();
    expect(status).toMatchObject({
      configured: true,
      app: { id: 42, slug: 'openfix-abc' },
      installUrl: 'https://github.com/apps/openfix-abc/installations/new',
      installations: [{ id: 11, account: 'acme', repositorySelection: 'selected' }],
    });
    expect(JSON.stringify(status)).not.toContain('client-secret');
    expect(JSON.stringify(status)).not.toContain('PRIVATE KEY');

    const rows = await ctx.handle.db.select().from(settings).where(eq(settings.key, 'github.app'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.encrypted).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('client-secret');
    expect(JSON.stringify(rows)).not.toContain('PRIVATE KEY');
  });

  it('signs app requests with a valid RS256 JWT', async () => {
    await connect();
    await call('GET', '/api/github/status');
    const request = fake.requests.find((entry) =>
      entry.url.endsWith('/app/installations?per_page=100'),
    );
    const jwt = request?.headers['authorization']?.replace('Bearer ', '') ?? '';
    const [header, payload, signature] = jwt.split('.');
    const verifier = createVerify('RSA-SHA256').update(`${header}.${payload}`);
    expect(verifier.verify(publicKey, Buffer.from(signature ?? '', 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(payload ?? '', 'base64url').toString()).iss).toBe('42');
  });

  it('resolves repositories case-insensitively and caches installation tokens', async () => {
    await connect();
    const { github } = ctx.container;
    expect(await github.accessibleRepos()).toEqual(new Set(['acme/shop']));
    expect((await github.tokenForRepo('ACME/shop')).token).toBe('ghs_installation');
    expect((await github.repoInfo('Acme/Shop')).defaultBranch).toBe('develop');
    expect(fake.requests.filter((request) => request.url.endsWith('/access_tokens'))).toHaveLength(
      1,
    );
    await expect(github.tokenForRepo('other/repo')).rejects.toThrow(/not installed/);
  });

  it('opens a pull request or reuses the open one for the branch', async () => {
    await connect();
    const { github } = ctx.container;
    const input = { title: 't', body: 'b', head: 'openfix/x', base: 'main' };

    expect(await github.openPullRequest('Acme/Shop', input)).toEqual({
      url: 'https://github.com/Acme/Shop/pull/3',
      number: 3,
      created: true,
    });
    const created = fake.requests.find(
      (request) => request.method === 'POST' && request.url.endsWith('/pulls'),
    );
    expect(created?.body).toMatchObject({ head: 'openfix/x', base: 'main', draft: false });

    openPulls = [{ html_url: 'https://github.com/Acme/Shop/pull/3', number: 3 }];
    expect(await github.openPullRequest('Acme/Shop', input)).toMatchObject({
      number: 3,
      created: false,
    });
    await github.comment('Acme/Shop', 3, 'updated');
    expect(fake.requests.at(-1)?.url).toContain('/issues/3/comments');
  });

  it('disconnects the app', async () => {
    await connect();
    expect((await call('DELETE', '/api/github/app')).statusCode).toBe(200);
    expect((await call('GET', '/api/github/status')).json().configured).toBe(false);
    expect(await ctx.container.github.accessibleRepos()).toBeNull();
  });
});

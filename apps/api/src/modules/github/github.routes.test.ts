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
  const acme = {
    id: 11,
    account: { login: 'acme', type: 'Organization' },
    repository_selection: 'selected',
    html_url: 'https://github.com/organizations/acme/settings/installations/11',
  };
  const globex = {
    id: 22,
    account: { login: 'globex', type: 'Organization' },
    repository_selection: 'all',
    html_url: 'https://github.com/organizations/globex/settings/installations/22',
  };
  let installations: Array<typeof acme>;

  beforeEach(async () => {
    openPulls = [];
    installations = [acme];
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
      'GET /app/installations': () => installations,
      'GET /app/installations/11': () => installations[0],
      'GET /app/installations/22': () => installations[1],
      'POST /app/installations/11/access_tokens': () => ({
        token: 'ghs_installation',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      }),
      'POST /app/installations/22/access_tokens': () => ({
        token: 'ghs_other',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      }),
      'GET /installation/repositories': (request: { headers: Record<string, string> }) =>
        request.headers['authorization'] === 'Bearer ghs_other'
          ? { repositories: [{ full_name: 'Globex/Portal' }] }
          : { repositories: [{ full_name: 'Acme/Shop' }] },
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

  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
    ctx.app.inject({
      method,
      url,
      headers: { cookie: ctx.cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  const connect = async (options: { allow?: string[] } = {}): Promise<void> => {
    const { state } = (await call('POST', '/api/github/manifest')).json();
    const response = await call('GET', `/api/github/callback?code=the-code&state=${state}`);
    expect(response.statusCode).toBe(302);
    if (options.allow) await call('PUT', '/api/github/access', { allowedAccounts: options.allow });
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
    expect(manifest.public).toBe(true);
  });

  it('can create a private app under an organization', async () => {
    const result = (
      await call('POST', '/api/github/manifest', { organization: 'acme', public: false })
    ).json();
    expect(result.postUrl).toContain(
      'https://github.com/organizations/acme/settings/apps/new?state=',
    );
    expect(JSON.parse(result.manifest).public).toBe(false);
    expect(
      (await call('POST', '/api/github/manifest', { organization: 'bad name!' })).statusCode,
    ).toBe(400);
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
      restricted: true,
      installations: [
        { id: 11, account: 'acme', accountType: 'organization', repositorySelection: 'selected' },
      ],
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
      entry.url.endsWith('/app/installations?per_page=100&page=1'),
    );
    const jwt = request?.headers['authorization']?.replace('Bearer ', '') ?? '';
    const [header, payload, signature] = jwt.split('.');
    const verifier = createVerify('RSA-SHA256').update(`${header}.${payload}`);
    expect(verifier.verify(publicKey, Buffer.from(signature ?? '', 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(payload ?? '', 'base64url').toString()).iss).toBe('42');
  });

  it('resolves repositories case-insensitively and caches installation tokens', async () => {
    await connect({ allow: ['acme'] });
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
    await connect({ allow: ['acme'] });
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

  it('uses nothing until an account is allowed, then several organizations at once', async () => {
    installations = [acme, globex];
    await connect();
    const { github } = ctx.container;

    // A new app starts closed: both accounts are installed, none is allowed.
    const closed = (await call('GET', '/api/github/status')).json();
    expect(closed.restricted).toBe(true);
    expect(closed.installations.map((entry: { allowed: boolean }) => entry.allowed)).toEqual([
      false,
      false,
    ]);
    expect(await github.accessibleRepos()).toEqual(new Set());
    await expect(github.tokenForRepo('Acme/Shop')).rejects.toThrow(/not allowed/);
    expect(await github.blockedAccounts()).toEqual(new Set(['acme', 'globex']));

    const opened = await call('PUT', '/api/github/access', {
      allowedAccounts: ['Acme', 'globex', 'ACME'],
    });
    expect(opened.statusCode).toBe(200);
    expect(opened.json().installations.map((entry: { allowed: boolean }) => entry.allowed)).toEqual(
      [true, true],
    );
    expect(await github.accessibleRepos()).toEqual(new Set(['acme/shop', 'globex/portal']));
    expect((await github.tokenForRepo('Globex/Portal')).token).toBe('ghs_other');
    expect((await github.tokenForRepo('Acme/Shop')).token).toBe('ghs_installation');
    expect(await github.allowedAccounts()).toEqual(['Acme', 'globex']);

    // Taking an account away stops the access to its repositories again.
    await call('PUT', '/api/github/access', { allowedAccounts: ['acme'] });
    expect(await github.accessibleRepos()).toEqual(new Set(['acme/shop']));
    await expect(github.tokenForRepo('Globex/Portal')).rejects.toThrow(/Globex is not allowed/);
    await expect(github.tokenForRepo('unknown/repo')).rejects.toThrow(/not installed/);
  });

  it('keeps every installation of an app connected before the allowlist existed', async () => {
    installations = [acme, globex];
    await connect();
    await ctx.handle.db.delete(settings).where(eq(settings.key, 'github.access'));
    ctx.container.github.invalidate();
    const status = (await call('GET', '/api/github/status')).json();
    expect(status.restricted).toBe(false);
    expect(status.installations.every((entry: { allowed: boolean }) => entry.allowed)).toBe(true);
    expect(await ctx.container.github.accessibleRepos()).toEqual(
      new Set(['acme/shop', 'globex/portal']),
    );
  });

  it('rejects invalid account names', async () => {
    expect(
      (await call('PUT', '/api/github/access', { allowedAccounts: ['ok', 'not ok/../'] }))
        .statusCode,
    ).toBe(400);
  });

  describe('install flow', () => {
    const stateOf = (url: string): string => new URL(url).searchParams.get('state') ?? '';

    it('allows the account of an installation that comes back with the issued state', async () => {
      await connect();
      installations = [acme, globex];
      const { url } = (await call('POST', '/api/github/install')).json();
      expect(url).toMatch(/^https:\/\/github\.com\/apps\/openfix-abc\/installations\/new\?state=/);

      const response = await call(
        'GET',
        `/api/github/setup?installation_id=22&setup_action=install&state=${stateOf(url)}`,
      );
      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe('/settings/github?github=installed&account=globex');
      expect(await ctx.container.github.allowedAccounts()).toEqual(['globex']);
      expect(await ctx.container.github.accessibleRepos()).toEqual(new Set(['globex/portal']));

      // The state is single use.
      const again = await call('GET', `/api/github/setup?installation_id=11&state=${stateOf(url)}`);
      expect(again.headers.location).toBe('/settings/github?github=installed');
      expect(await ctx.container.github.allowedAccounts()).toEqual(['globex']);
    });

    it('does not allow anything for a return without or with a wrong state', async () => {
      await connect();
      installations = [acme, globex];
      await call('POST', '/api/github/install');
      for (const query of ['installation_id=22', 'installation_id=22&state=forged']) {
        const response = await call('GET', `/api/github/setup?${query}`);
        expect(response.headers.location).toBe('/settings/github?github=installed');
      }
      expect(await ctx.container.github.allowedAccounts()).toEqual([]);
    });

    it('still redirects when GitHub cannot be asked about the installation', async () => {
      await connect();
      const { url } = (await call('POST', '/api/github/install')).json();
      installations = [];
      fake.set('GET /app/installations/99', () => new Response('{}', { status: 500 }));
      const response = await call(
        'GET',
        `/api/github/setup?installation_id=99&state=${stateOf(url)}`,
      );
      expect(response.statusCode).toBe(302);
      expect(await ctx.container.github.allowedAccounts()).toEqual([]);
    });

    it('needs a connected app', async () => {
      expect((await call('POST', '/api/github/install')).statusCode).toBe(409);
    });
  });

  it('disconnects the app', async () => {
    await connect();
    expect((await call('DELETE', '/api/github/app')).statusCode).toBe(200);
    expect((await call('GET', '/api/github/status')).json().configured).toBe(false);
    expect(await ctx.container.github.accessibleRepos()).toBeNull();
  });
});

import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resources } from '../../platform/db/schema';
import { createTestApp, type TestApp } from '../../test/app';
import { FIXTURE_REPO, seedVulnerability } from '../../test/fixtures';

const DOCKERFILE_STANDARD = 'FROM node:22-slim\nCMD ["node","index.js"]\n';
const DOCKERFILE_HARDENED = 'FROM dhi.io/node:22-dev AS build\nFROM dhi.io/node:22\n';

describe('hardened images', () => {
  let ctx: TestApp;
  let resourceId: string;
  let files: Map<string, string>;

  const call = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown) =>
    ctx.app.inject({
      method,
      url,
      headers: { cookie: ctx.cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  beforeEach(async () => {
    ctx = await createTestApp();
    await ctx.login();
    ({ resourceId } = await seedVulnerability(ctx));
    files = new Map([['Dockerfile', DOCKERFILE_STANDARD]]);
    const { github } = ctx.container;
    vi.spyOn(github, 'accessibleRepos').mockResolvedValue(new Set([FIXTURE_REPO]));
    vi.spyOn(github, 'repoInfo').mockResolvedValue({ defaultBranch: 'main' });
    vi.spyOn(github, 'readFile').mockImplementation(
      async (_repo, filePath) => files.get(filePath) ?? null,
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.close();
  });

  describe('settings', () => {
    it('is off by default and points at Docker Hardened Images', async () => {
      expect((await call('GET', '/api/settings/hardened-images')).json()).toEqual({
        enabled: false,
        registry: 'dhi.io',
        username: '',
        hasPassword: false,
      });
    });

    it('keeps the password encrypted and never returns it', async () => {
      const saved = await call('PUT', '/api/settings/hardened-images', {
        enabled: true,
        registry: 'DHI.io',
        username: 'dockeruser',
        password: 'dckr_pat_secret',
      });
      expect(saved.statusCode).toBe(200);
      expect(saved.json()).toEqual({
        enabled: true,
        registry: 'dhi.io',
        username: 'dockeruser',
        hasPassword: true,
      });
      expect(saved.body).not.toContain('dckr_pat_secret');
      expect(await ctx.container.settings.getHardenedImagesRuntime()).toEqual({
        enabled: true,
        registry: 'dhi.io',
        auth: { username: 'dockeruser', password: 'dckr_pat_secret' },
      });

      // Saving again without a password keeps the stored one.
      await call('PUT', '/api/settings/hardened-images', {
        enabled: true,
        registry: 'dhi.io',
        username: 'dockeruser',
      });
      expect((await call('GET', '/api/settings/hardened-images')).json().hasPassword).toBe(true);

      const cleared = await call('PUT', '/api/settings/hardened-images', {
        enabled: true,
        registry: 'dhi.io',
        username: '',
        clearPassword: true,
      });
      expect(cleared.json().hasPassword).toBe(false);
      expect((await ctx.container.settings.getHardenedImagesRuntime()).auth).toBeNull();
    });

    it('rejects registries that are not a host name and a password without a user', async () => {
      for (const registry of ['https://dhi.io', 'dhi.io/library', 'docker hub', '']) {
        const response = await call('PUT', '/api/settings/hardened-images', {
          enabled: true,
          registry,
          username: '',
        });
        expect(response.statusCode, registry).toBe(400);
      }
      const noUser = await call('PUT', '/api/settings/hardened-images', {
        enabled: true,
        registry: 'dhi.io',
        username: '',
        password: 'x',
      });
      expect(noUser.statusCode).toBe(400);
      expect(
        (
          await call('PUT', '/api/settings/hardened-images', {
            enabled: true,
            registry: 'cgr.dev',
            username: '',
          })
        ).statusCode,
      ).toBe(200);
    });
  });

  describe('checks', () => {
    const enable = (registry = 'dhi.io') =>
      call('PUT', '/api/settings/hardened-images', { enabled: true, registry, username: '' });

    it('does nothing and shows nothing while the feature is off', async () => {
      expect(await ctx.container.images.checkDue()).toBe(0);
      expect((await call('POST', `/api/resources/${resourceId}/image-check`)).json()).toBeNull();
      const dashboard = (await call('GET', '/api/dashboard')).json();
      expect(dashboard.hardenedImages).toBeNull();
      const [resource] = (await call('GET', '/api/resources')).json();
      expect(resource.imageCheck).toBeNull();
    });

    it('reads the Dockerfile from the repository and reports it on the application and dashboard', async () => {
      await enable();
      expect((await call('GET', '/api/dashboard')).json().hardenedImages).toMatchObject({
        applications: 1,
        pending: 1,
      });

      expect(await ctx.container.images.checkDue()).toBe(1);
      let [resource] = (await call('GET', '/api/resources')).json();
      expect(resource.imageCheck).toMatchObject({
        status: 'standard',
        source: 'Dockerfile',
        images: [{ ref: 'node:22-slim', hardened: false }],
      });
      expect((await call('GET', '/api/dashboard')).json().hardenedImages).toEqual({
        registry: 'dhi.io',
        applications: 1,
        hardened: 0,
        partial: 0,
        standard: 1,
        unknown: 0,
        pending: 0,
      });

      // A fresh check is not repeated before a day passed ...
      expect(await ctx.container.images.checkDue()).toBe(0);
      // ... but a manual check always reads the repository again.
      files.set('Dockerfile', DOCKERFILE_HARDENED);
      const manual = await call('POST', `/api/resources/${resourceId}/image-check`);
      expect(manual.json()).toMatchObject({ status: 'hardened' });
      [resource] = (await call('GET', '/api/resources')).json();
      expect(resource.imageCheck.status).toBe('hardened');
    });

    it('checks again when the registry changes and keeps the source metadata intact', async () => {
      await enable();
      await ctx.container.images.checkDue();
      await ctx.handle.db
        .update(resources)
        .set({ metadata: { buildPack: 'dockerfile' } })
        .where(eq(resources.id, resourceId));
      // The first write must not have been lost by a metadata write of the source check.
      await ctx.container.images.checkNow(resourceId);
      const [row] = await ctx.handle.db
        .select()
        .from(resources)
        .where(eq(resources.id, resourceId));
      expect(row?.metadata).toMatchObject({
        buildPack: 'dockerfile',
        imageCheck: { status: 'standard' },
      });

      await enable('cgr.dev');
      const [resource] = (await call('GET', '/api/resources')).json();
      expect(resource.imageCheck).toBeNull();
      expect(await ctx.container.images.checkDue()).toBe(1);
    });

    it('says why it cannot tell', async () => {
      await enable();
      files.clear();
      expect((await ctx.container.images.checkNow(resourceId))?.note).toContain(
        'No Dockerfile found',
      );

      vi.spyOn(ctx.container.github, 'accessibleRepos').mockResolvedValue(new Set());
      expect((await ctx.container.images.checkNow(resourceId))?.note).toContain('no access');

      await ctx.handle.db
        .update(resources)
        .set({ metadata: { buildPack: 'nixpacks' } })
        .where(eq(resources.id, resourceId));
      expect((await ctx.container.images.checkNow(resourceId))?.note).toContain('no Dockerfile');
    });
  });
});

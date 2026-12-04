import type { Finding, Resource } from '@openfix/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test/app';
import type { IssueSource, RawFinding, SourceSnapshot } from '../sources/source';

const DAY_MS = 24 * 60 * 60 * 1000;

const vuln = (id: string, fixAvailable: boolean | undefined, severity: RawFinding['severity']) =>
  ({
    resourceExternalId: 'shop',
    kind: 'vulnerability',
    fingerprint: `vulnerability:shop:${id}`,
    severity,
    title: `${id} in lodash`,
    summary: fixAvailable === false ? 'No upstream fix available yet.' : 'Fix available.',
    details: fixAvailable === undefined ? {} : { fixAvailable },
  }) satisfies RawFinding;

const snapshotOf = (findings: RawFinding[]): SourceSnapshot => ({
  scope: 'security',
  resources: [{ externalId: 'shop', kind: 'application', name: 'Shop' }],
  resourcesComplete: true,
  findings,
  coverage: { vulnerability: ['shop'] },
  warnings: [],
});

describe('findings without an upstream fix, bulk actions and muting', () => {
  let ctx: TestApp;
  let snapshot: SourceSnapshot;
  let now: Date;
  let sourceId: string;

  beforeEach(async () => {
    now = new Date('2026-06-01T10:00:00Z');
    snapshot = snapshotOf([
      vuln('CVE-1', true, 'high'),
      vuln('CVE-2', false, 'critical'),
      vuln('CVE-3', undefined, 'low'),
    ]);
    ctx = await createTestApp({
      deps: {
        clock: () => now,
        sourceFactories: {
          coolify: (): IssueSource => ({
            type: 'coolify',
            testConnection: async () => ({ version: null, resourceCount: 1 }),
            collect: async () => snapshot,
          }),
        },
      },
    });
    await ctx.login();
    const source = await ctx.container.sources.create({
      type: 'coolify',
      name: 'prod',
      baseUrl: 'https://c.example',
      token: 'tok',
      enabled: true,
    });
    sourceId = source.id;
    await ctx.container.checks.run(sourceId, 'security');
  });

  afterEach(async () => {
    await ctx.close();
  });

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
    ctx.app.inject({
      method,
      url,
      headers: { cookie: ctx.cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  const list = async (query: string): Promise<Finding[]> =>
    (await call('GET', `/api/findings?${query}`)).json();
  const titles = (rows: Finding[]): string[] => rows.map((row) => row.title.split(' ')[0] ?? '');
  const idOf = async (cve: string): Promise<string> => {
    const row = (await list('status=open')).find((entry) => entry.title.startsWith(cve));
    if (!row) throw new Error(`${cve} not found`);
    return row.id;
  };

  describe('no upstream fix', () => {
    it('is on by default and lists the findings in separate sections', async () => {
      expect((await call('GET', '/api/settings/findings')).json()).toEqual({
        separateNoFix: true,
      });

      const needed = await list('status=open&awaitingFix=false');
      expect(titles(needed).sort()).toEqual(['CVE-1', 'CVE-3']);
      expect(needed.every((finding) => !finding.awaitingFix)).toBe(true);

      const waiting = await list('status=open&awaitingFix=true');
      expect(titles(waiting)).toEqual(['CVE-2']);
      expect(waiting[0]?.awaitingFix).toBe(true);

      expect(await list('status=open')).toHaveLength(3);
    });

    it('keeps them out of the counts', async () => {
      const dashboard = (await call('GET', '/api/dashboard')).json();
      expect(dashboard.openBySeverity).toMatchObject({ critical: 0, high: 1, low: 1 });
      expect(dashboard.awaitingFix).toBe(1);
      expect(dashboard.recentFindings).toHaveLength(2);

      const [shop] = (await call('GET', '/api/resources')).json() as Resource[];
      expect(shop).toMatchObject({ openFindings: 2, awaitingFix: 1 });
    });

    it('counts everything again when the setting is off', async () => {
      const saved = await call('PUT', '/api/settings/findings', { separateNoFix: false });
      expect(saved.json()).toEqual({ separateNoFix: false });

      const dashboard = (await call('GET', '/api/dashboard')).json();
      expect(dashboard.openBySeverity.critical).toBe(1);
      expect(dashboard.awaitingFix).toBe(0);
      const [shop] = (await call('GET', '/api/resources')).json() as Resource[];
      expect(shop).toMatchObject({ openFindings: 3, awaitingFix: 0 });

      expect(await list('status=open&awaitingFix=true')).toEqual([]);
      const needed = await list('status=open&awaitingFix=false');
      expect(needed).toHaveLength(3);
      expect(needed.every((finding) => !finding.awaitingFix)).toBe(true);
    });

    it('moves a finding to the needed list once a fix exists', async () => {
      snapshot = snapshotOf([
        vuln('CVE-1', true, 'high'),
        vuln('CVE-2', true, 'critical'),
        vuln('CVE-3', undefined, 'low'),
      ]);
      await ctx.container.checks.run(sourceId, 'security');

      expect(await list('status=open&awaitingFix=true')).toEqual([]);
      expect(titles(await list('status=open&awaitingFix=false')).sort()).toEqual([
        'CVE-1',
        'CVE-2',
        'CVE-3',
      ]);
      const dashboard = (await call('GET', '/api/dashboard')).json();
      expect(dashboard.openBySeverity.critical).toBe(1);
      expect(dashboard.awaitingFix).toBe(0);
    });

    it('rejects an invalid awaitingFix filter', async () => {
      expect((await call('GET', '/api/findings?awaitingFix=maybe')).statusCode).toBe(400);
    });
  });

  describe('bulk actions', () => {
    it('ignores and reopens many findings at once', async () => {
      const ids = [await idOf('CVE-1'), await idOf('CVE-2')];
      const ignored = await call('POST', '/api/findings/bulk', { action: 'ignore', ids });
      expect(ignored.json()).toEqual({ updated: 2, skipped: 0 });
      expect(titles(await list('status=ignored')).sort()).toEqual(['CVE-1', 'CVE-2']);
      expect(titles(await list('status=open'))).toEqual(['CVE-3']);

      const again = await call('POST', '/api/findings/bulk', { action: 'ignore', ids });
      expect(again.json()).toEqual({ updated: 0, skipped: 2 });

      const reopened = await call('POST', '/api/findings/bulk', { action: 'reopen', ids });
      expect(reopened.json()).toEqual({ updated: 2, skipped: 0 });
      expect(await list('status=ignored')).toEqual([]);
      expect(await list('status=open')).toHaveLength(3);
    });

    it('mutes for a number of days and shows the end date', async () => {
      const ids = [await idOf('CVE-1'), await idOf('CVE-3')];
      const muted = await call('POST', '/api/findings/bulk', { action: 'mute', ids, days: 7 });
      expect(muted.json()).toEqual({ updated: 2, skipped: 0 });

      const rows = await list('status=muted');
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.status).toBe('muted');
        expect(row.mutedUntil).toBe(new Date(now.getTime() + 7 * DAY_MS).toISOString());
      }
      expect(titles(await list('status=open'))).toEqual(['CVE-2']);
      const dashboard = (await call('GET', '/api/dashboard')).json();
      expect(dashboard.openBySeverity).toMatchObject({ high: 0, low: 0 });

      const extended = await call('POST', '/api/findings/bulk', {
        action: 'mute',
        ids: [ids[0]],
        days: 30,
      });
      expect(extended.json()).toEqual({ updated: 1, skipped: 0 });
      const [first] = await list('status=muted&severity=high');
      expect(first?.mutedUntil).toBe(new Date(now.getTime() + 30 * DAY_MS).toISOString());
    });

    it('brings muted findings back when the time is up', async () => {
      const ids = [await idOf('CVE-1'), await idOf('CVE-3')];
      await call('POST', '/api/findings/bulk', { action: 'mute', ids: [ids[0]], days: 1 });
      await call('POST', '/api/findings/bulk', { action: 'mute', ids: [ids[1]], days: 10 });

      now = new Date(now.getTime() + 2 * DAY_MS);
      expect(await ctx.container.findings.unmuteExpired()).toBe(1);
      expect(titles(await list('status=open')).sort()).toEqual(['CVE-1', 'CVE-2']);
      const [back] = await list('status=open&severity=high');
      expect(back?.mutedUntil).toBeNull();
      expect(titles(await list('status=muted'))).toEqual(['CVE-3']);

      expect(await ctx.container.findings.unmuteExpired()).toBe(0);
    });

    it('reopens muted findings early and ignores muting of ignored ones', async () => {
      const [first, second] = [await idOf('CVE-1'), await idOf('CVE-3')];
      await call('POST', '/api/findings/bulk', { action: 'mute', ids: [first], days: 30 });
      await call('POST', '/api/findings/bulk', { action: 'ignore', ids: [second] });

      const mute = await call('POST', '/api/findings/bulk', {
        action: 'mute',
        ids: [second],
        days: 5,
      });
      expect(mute.json()).toEqual({ updated: 0, skipped: 1 });

      const reopen = await call('POST', '/api/findings/bulk', {
        action: 'reopen',
        ids: [first, second],
      });
      expect(reopen.json()).toEqual({ updated: 2, skipped: 0 });
      const [row] = await list('status=open&severity=high');
      expect(row?.mutedUntil).toBeNull();
    });

    it('skips unknown, duplicate and resolved findings', async () => {
      const id = await idOf('CVE-3');
      snapshot = snapshotOf([vuln('CVE-1', true, 'high'), vuln('CVE-2', false, 'critical')]);
      await ctx.container.checks.run(sourceId, 'security');
      expect(titles(await list('status=resolved'))).toEqual(['CVE-3']);

      const result = await call('POST', '/api/findings/bulk', {
        action: 'ignore',
        ids: [id, id, '0f8fad5b-d9cb-469f-a165-70867728950e'],
      });
      expect(result.json()).toEqual({ updated: 0, skipped: 2 });
      expect(titles(await list('status=resolved'))).toEqual(['CVE-3']);
    });

    it('validates the request', async () => {
      const id = await idOf('CVE-1');
      const post = async (payload: unknown) =>
        (await call('POST', '/api/findings/bulk', payload)).statusCode;
      expect(await post({ action: 'ignore', ids: [] })).toBe(400);
      expect(await post({ action: 'ignore', ids: ['nope'] })).toBe(400);
      expect(await post({ action: 'mute', ids: [id] })).toBe(400);
      expect(await post({ action: 'mute', ids: [id], days: 0 })).toBe(400);
      expect(await post({ action: 'mute', ids: [id], days: 1000 })).toBe(400);
      expect(await post({ action: 'delete', ids: [id] })).toBe(400);
    });

    it('requires a session', async () => {
      const response = await ctx.app.inject({
        method: 'POST',
        url: '/api/findings/bulk',
        payload: { action: 'ignore', ids: [await idOf('CVE-1')] },
      });
      expect(response.statusCode).toBe(401);
    });

    it('does not let muted findings start a fix run', async () => {
      const id = await idOf('CVE-1');
      await call('POST', '/api/findings/bulk', { action: 'mute', ids: [id], days: 3 });
      const started = await call('POST', '/api/runs', { findingIds: [id] });
      expect(started.statusCode).toBe(400);
      expect(started.json().error.message).toBe('Only open findings can be fixed');
    });
  });
});

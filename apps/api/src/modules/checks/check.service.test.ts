import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test/app';
import type { NotificationTransport, AppriseMessage } from '../notifications/apprise.client';
import type { IssueSource, SourceSnapshot } from '../sources/source';
import { isDue } from './scheduler';
import type { SourceRow } from '../sources/sources.service';

class RecordingTransport implements NotificationTransport {
  sent: AppriseMessage[] = [];
  ok = true;
  async send(message: AppriseMessage) {
    this.sent.push(message);
    return this.ok ? { ok: true, message: 'ok' } : { ok: false, message: 'down' };
  }
  async health() {
    return { ok: true, message: 'ok' };
  }
}

let t: TestApp;
let transport: RecordingTransport;
let snapshot: SourceSnapshot | Error;

const baseSnapshot = (overrides: Partial<SourceSnapshot> = {}): SourceSnapshot => ({
  scope: 'health',
  resources: [
    { externalId: 'app-1', kind: 'application', name: 'web', status: 'exited' },
    { externalId: 'app-2', kind: 'application', name: 'third-party', status: 'exited' },
  ],
  resourcesComplete: true,
  findings: ['app-1', 'app-2'].map((id) => ({
    resourceExternalId: id,
    kind: 'resource_unhealthy' as const,
    fingerprint: `resource_unhealthy:${id}`,
    severity: 'high' as const,
    title: `${id} is down`,
    summary: 'exited',
    details: {},
  })),
  coverage: { resource_unhealthy: ['app-1', 'app-2'] },
  warnings: [],
  ...overrides,
});

beforeEach(async () => {
  transport = new RecordingTransport();
  snapshot = baseSnapshot();
  t = await createTestApp({
    configure: () => undefined,
    deps: {
      transport,
      sourceFactories: {
        coolify: (): IssueSource => ({
          type: 'coolify',
          testConnection: async () => ({ version: null, resourceCount: 0 }),
          collect: async () => {
            if (snapshot instanceof Error) throw snapshot;
            return snapshot;
          },
        }),
      },
    },
  });
  await t.login();
});
afterEach(async () => {
  await t.close();
});

async function addSourceAndTarget(
  events: string[] = ['finding.new', 'finding.resolved', 'check.failed'],
) {
  const source = await t.container.sources.create({
    type: 'coolify',
    name: 'prod',
    baseUrl: 'https://c.example',
    token: 'tok',
    enabled: true,
  });
  await t.container.notifications.create({
    name: 'ops',
    urls: ['discord://id/token'],
    events: events as never,
    enabled: true,
  });
  return source;
}

describe('CheckService', () => {
  it('ingests findings and notifies once, skipping excluded resources', async () => {
    const source = await addSourceAndTarget();
    expect(await t.container.checks.run(source.id, 'health')).toBe('ok');
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]?.title).toContain('2 new findings');

    const [resource] = (await t.container.resources.list()).filter(
      (entry) => entry.name === 'third-party',
    );
    await t.container.resources.update(resource!.id, { excluded: true, excludeReason: 'vendor' });

    snapshot = baseSnapshot({
      findings: [
        ...(snapshot as SourceSnapshot).findings,
        {
          resourceExternalId: 'app-2',
          kind: 'resource_unhealthy',
          fingerprint: 'extra',
          severity: 'critical',
          title: 'extra',
          summary: '',
          details: {},
        },
      ],
    });
    transport.sent = [];
    await t.container.checks.run(source.id, 'health');
    expect(transport.sent).toHaveLength(0);
  });

  it('notifies about resolved findings only to subscribed targets', async () => {
    const source = await addSourceAndTarget(['finding.resolved']);
    await t.container.checks.run(source.id, 'health');
    expect(transport.sent).toHaveLength(0);
    snapshot = baseSnapshot({ findings: [] });
    await t.container.checks.run(source.id, 'health');
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]?.title).toContain('resolved');
  });

  it('announces a finding without an upstream fix only once a fix exists', async () => {
    const source = await addSourceAndTarget();
    const vulnerability = (fixAvailable: boolean) => ({
      resourceExternalId: 'app-1',
      kind: 'vulnerability' as const,
      fingerprint: 'vulnerability:app-1:CVE-7',
      severity: 'high' as const,
      title: 'CVE-7 in lodash',
      summary: fixAvailable ? 'Fix available.' : 'No upstream fix available yet.',
      details: { fixAvailable },
    });
    snapshot = baseSnapshot({ findings: [vulnerability(false)] });
    await t.container.checks.run(source.id, 'health');
    expect(transport.sent).toHaveLength(0);

    snapshot = baseSnapshot({ findings: [vulnerability(true)] });
    await t.container.checks.run(source.id, 'health');
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]?.title).toContain('1 new finding');

    transport.sent = [];
    await t.container.checks.run(source.id, 'health');
    expect(transport.sent).toHaveLength(0);
  });

  it('still announces findings without an upstream fix when the setting is off', async () => {
    const source = await addSourceAndTarget();
    await t.container.settings.setFindings({ separateNoFix: false });
    snapshot = baseSnapshot({
      findings: [
        {
          resourceExternalId: 'app-1',
          kind: 'vulnerability',
          fingerprint: 'vulnerability:app-1:CVE-8',
          severity: 'high',
          title: 'CVE-8 in lodash',
          summary: 'No upstream fix available yet.',
          details: { fixAvailable: false },
        },
      ],
    });
    await t.container.checks.run(source.id, 'health');
    expect(transport.sent).toHaveLength(1);
  });

  it('records failures, notifies once and keeps findings untouched', async () => {
    const source = await addSourceAndTarget();
    await t.container.checks.run(source.id, 'health');
    transport.sent = [];

    snapshot = new Error('boom');
    expect(await t.container.checks.run(source.id, 'health')).toBe('error');
    expect(await t.container.checks.run(source.id, 'health')).toBe('error');
    expect(transport.sent.filter((message) => message.title.includes('failed'))).toHaveLength(1);

    const [row] = await t.container.sources.list();
    expect(row?.lastCheckStatus).toBe('error');
    expect(row?.lastError).toBe('boom');
    expect(await t.container.findings.list({ status: 'open', limit: 50 })).toHaveLength(2);
  });

  it('marks a check with warnings as partial', async () => {
    const source = await addSourceAndTarget();
    snapshot = baseSnapshot({ warnings: ['could not load deployments of web'] });
    expect(await t.container.checks.run(source.id, 'health')).toBe('partial');
    const [row] = await t.container.sources.list();
    expect(row?.lastCheckStatus).toBe('partial');
  });

  it('records delivery failures in the notification log', async () => {
    const source = await addSourceAndTarget();
    transport.ok = false;
    await t.container.checks.run(source.id, 'health');
    const log = await t.container.notifications.history();
    expect(log[0]).toMatchObject({ status: 'failed', event: 'finding.new' });
  });
});

describe('isDue', () => {
  const now = new Date('2026-01-02T00:00:00Z');
  const row = (overrides: Partial<SourceRow>): SourceRow =>
    ({
      lastHealthCheckAt: null,
      lastSecurityCheckAt: null,
      lastCheckStatus: null,
      ...overrides,
    }) as SourceRow;
  const schedule = { healthIntervalMinutes: 15, securityIntervalMinutes: 1440 };

  it('is due when never checked', () => {
    expect(isDue(row({}), 'health', schedule, now)).toBe(true);
  });
  it('respects the configured interval per scope', () => {
    const last = new Date(now.getTime() - 20 * 60_000);
    expect(isDue(row({ lastHealthCheckAt: last }), 'health', schedule, now)).toBe(true);
    expect(isDue(row({ lastSecurityCheckAt: last }), 'security', schedule, now)).toBe(false);
  });
  it('retries sooner after an error', () => {
    const last = new Date(now.getTime() - 20 * 60_000);
    expect(
      isDue(
        row({ lastSecurityCheckAt: last, lastCheckStatus: 'error' }),
        'security',
        schedule,
        now,
      ),
    ).toBe(true);
  });
});

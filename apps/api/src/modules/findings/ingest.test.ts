import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase } from '../../test/db';
import type { DatabaseHandle } from '../../platform/db/client';
import { findingAssessments, findings, resources, sources } from '../../platform/db/schema';
import type { RawFinding, SourceSnapshot } from '../sources/source';
import { ingestSnapshot } from './ingest';

let handle: DatabaseHandle;
let sourceId: string;
const clock = () => new Date('2026-03-01T12:00:00Z');

beforeAll(async () => {
  handle = await createTestDatabase();
  const [source] = await handle.db
    .insert(sources)
    .values({ type: 'coolify', name: 'main', baseUrl: 'https://c.example', secret: 'x' })
    .returning();
  sourceId = source!.id;
});
afterAll(async () => {
  await handle.close();
});

const vuln = (resource: string, id: string): RawFinding => ({
  resourceExternalId: resource,
  kind: 'vulnerability',
  fingerprint: `vulnerability:${resource}:${id}`,
  severity: 'high',
  title: `${id} in pkg`,
  summary: 'fix available',
  details: { id },
});

const snapshot = (overrides: Partial<SourceSnapshot>): SourceSnapshot => ({
  scope: 'security',
  resources: [
    { externalId: 'a', kind: 'application', name: 'app-a' },
    { externalId: 'b', kind: 'application', name: 'app-b' },
  ],
  resourcesComplete: false,
  findings: [],
  coverage: {},
  warnings: [],
  ...overrides,
});

const statusOf = async (fingerprint: string): Promise<string | undefined> => {
  const [row] = await handle.db
    .select()
    .from(findings)
    .where(eq(findings.fingerprint, fingerprint));
  return row?.status;
};

describe('ingestSnapshot', () => {
  it('creates resources and findings, then stays idempotent', async () => {
    const first = await ingestSnapshot(
      handle.db,
      clock,
      sourceId,
      snapshot({
        findings: [vuln('a', 'CVE-1'), vuln('a', 'CVE-2'), vuln('b', 'CVE-3')],
        coverage: { vulnerability: ['a', 'b'] },
      }),
    );
    expect(first.created).toHaveLength(3);
    expect(first.resolved).toHaveLength(0);

    const second = await ingestSnapshot(
      handle.db,
      clock,
      sourceId,
      snapshot({
        findings: [vuln('a', 'CVE-1'), vuln('a', 'CVE-2'), vuln('b', 'CVE-3')],
        coverage: { vulnerability: ['a', 'b'] },
      }),
    );
    expect(second.created).toHaveLength(0);
    expect(second.reopened).toHaveLength(0);
    expect(await handle.db.select().from(findings)).toHaveLength(3);
  });

  it('resolves only findings of resources that were fully covered', async () => {
    const result = await ingestSnapshot(
      handle.db,
      clock,
      sourceId,
      snapshot({ findings: [vuln('a', 'CVE-1')], coverage: { vulnerability: ['a'] } }),
    );
    expect(result.resolved.map((finding) => finding.title)).toEqual(['CVE-2 in pkg']);
    expect(await statusOf('vulnerability:a:CVE-1')).toBe('open');
    expect(await statusOf('vulnerability:a:CVE-2')).toBe('resolved');
    expect(await statusOf('vulnerability:b:CVE-3')).toBe('open');
  });

  it('never resolves anything when coverage is empty', async () => {
    const result = await ingestSnapshot(
      handle.db,
      clock,
      sourceId,
      snapshot({ findings: [], coverage: {} }),
    );
    expect(result.resolved).toHaveLength(0);
    expect(await statusOf('vulnerability:b:CVE-3')).toBe('open');
  });

  it('reopens a resolved finding when it returns', async () => {
    const result = await ingestSnapshot(
      handle.db,
      clock,
      sourceId,
      snapshot({
        findings: [vuln('a', 'CVE-1'), vuln('a', 'CVE-2')],
        coverage: { vulnerability: ['a'] },
      }),
    );
    expect(result.reopened.map((finding) => finding.title)).toEqual(['CVE-2 in pkg']);
    expect(result.created).toHaveLength(0);
    expect(await statusOf('vulnerability:a:CVE-2')).toBe('open');
  });

  it('keeps ignored findings ignored while they persist', async () => {
    await handle.db
      .update(findings)
      .set({ status: 'ignored' })
      .where(eq(findings.fingerprint, 'vulnerability:b:CVE-3'));
    await ingestSnapshot(
      handle.db,
      clock,
      sourceId,
      snapshot({ findings: [vuln('b', 'CVE-3')], coverage: { vulnerability: ['b'] } }),
    );
    expect(await statusOf('vulnerability:b:CVE-3')).toBe('ignored');
  });

  it('flags excluded resources on ingested findings', async () => {
    await handle.db.update(resources).set({ excluded: true }).where(eq(resources.externalId, 'b'));
    const result = await ingestSnapshot(
      handle.db,
      clock,
      sourceId,
      snapshot({
        findings: [vuln('b', 'CVE-3'), vuln('b', 'CVE-4')],
        coverage: { vulnerability: ['b'] },
      }),
    );
    expect(result.created).toHaveLength(1);
    expect(result.created[0]?.resourceExcluded).toBe(true);
  });

  it('marks vanished resources as removed and resolves their findings on a complete discovery', async () => {
    const result = await ingestSnapshot(
      handle.db,
      clock,
      sourceId,
      snapshot({
        scope: 'health',
        resourcesComplete: true,
        resources: [{ externalId: 'a', kind: 'application', name: 'app-a' }],
      }),
    );
    expect(result.resourcesRemoved).toBe(1);
    const [removed] = await handle.db.select().from(resources).where(eq(resources.externalId, 'b'));
    expect(removed?.status).toBe('removed');
    expect(await statusOf('vulnerability:b:CVE-4')).toBe('resolved');
    expect(await statusOf('vulnerability:a:CVE-1')).toBe('open');
  });

  it('preserves repository data when a scope does not provide it', async () => {
    await ingestSnapshot(
      handle.db,
      clock,
      sourceId,
      snapshot({
        scope: 'health',
        resources: [
          {
            externalId: 'a',
            kind: 'application',
            name: 'app-a',
            status: 'running:healthy',
            repoFullName: 'acme/a',
            gitBranch: 'main',
          },
        ],
      }),
    );
    await ingestSnapshot(
      handle.db,
      clock,
      sourceId,
      snapshot({ resources: [{ externalId: 'a', kind: 'application', name: 'renamed' }] }),
    );
    const [row] = await handle.db.select().from(resources).where(eq(resources.externalId, 'a'));
    expect(row).toMatchObject({
      name: 'renamed',
      repoFullName: 'acme/a',
      gitBranch: 'main',
      status: 'running:healthy',
    });
  });
});

describe('verdicts across refreshes', () => {
  // Same key order as the Coolify mapper; Postgres jsonb stores the keys in another order.
  const details = {
    vulnerabilityId: 'CVE-2025-1',
    aliases: ['GHSA-x'],
    advisoryTitle: null,
    package: 'lodash',
    packageType: 'npm',
    installedVersion: '4.17.0',
    fixedIn: '4.17.21',
    fixAvailable: true,
    image: 'img:1',
    knownExploited: false,
    epss: 0.1,
    cvss: 7.5,
    advisoryUrl: null,
  };
  const fingerprint = 'vulnerability:v:CVE-2025-1';

  const refresh = (next: Record<string, unknown>, severity: RawFinding['severity'] = 'high') =>
    ingestSnapshot(
      handle.db,
      clock,
      sourceId,
      snapshot({
        resources: [{ externalId: 'v', kind: 'application', name: 'app-v' }],
        findings: [
          {
            resourceExternalId: 'v',
            kind: 'vulnerability',
            fingerprint,
            severity,
            title: 'CVE-2025-1 in lodash 4.17.0',
            summary: 'Fixed in 4.17.21.',
            details: next,
          },
        ],
      }),
    );

  const verdictCount = async (): Promise<number> => {
    const [row] = await handle.db
      .select()
      .from(findings)
      .where(eq(findings.fingerprint, fingerprint));
    return (
      await handle.db
        .select()
        .from(findingAssessments)
        .where(eq(findingAssessments.findingId, row?.id ?? ''))
    ).length;
  };

  beforeAll(async () => {
    await refresh(details);
    const [row] = await handle.db
      .select()
      .from(findings)
      .where(eq(findings.fingerprint, fingerprint));
    await handle.db.insert(findingAssessments).values({
      findingId: row?.id ?? '',
      resourceId: row?.resourceId ?? '',
      verdict: 'blocked',
      reason: 'Pinned by a parent package.',
      source: 'analysis',
      updatedAt: clock(),
    });
  });

  it('keeps the verdict when the same facts arrive again', async () => {
    await refresh(details);
    await refresh({ ...details });
    expect(await verdictCount()).toBe(1);
  });

  it('keeps the verdict when only scores drift, and stores the new scores', async () => {
    await refresh({ ...details, epss: 0.4, cvss: 8.1, knownExploited: true });
    expect(await verdictCount()).toBe(1);
    const [row] = await handle.db
      .select()
      .from(findings)
      .where(eq(findings.fingerprint, fingerprint));
    expect(row?.details).toMatchObject({ epss: 0.4, cvss: 8.1, knownExploited: true });
  });

  it('drops the verdict when a fact it rests on changes', async () => {
    await refresh({ ...details, epss: 0.4, cvss: 8.1, knownExploited: true, fixedIn: '4.18.0' });
    expect(await verdictCount()).toBe(0);
  });

  it('drops the verdict when the severity changes', async () => {
    await handle.db.insert(findingAssessments).values({
      findingId:
        (await handle.db.select().from(findings).where(eq(findings.fingerprint, fingerprint)))[0]
          ?.id ?? '',
      resourceId:
        (await handle.db.select().from(findings).where(eq(findings.fingerprint, fingerprint)))[0]
          ?.resourceId ?? '',
      verdict: 'blocked',
      reason: 'Again.',
      source: 'analysis',
      updatedAt: clock(),
    });
    await refresh(
      { ...details, fixedIn: '4.18.0', epss: 0.4, cvss: 8.1, knownExploited: true },
      'critical',
    );
    expect(await verdictCount()).toBe(0);
  });
});

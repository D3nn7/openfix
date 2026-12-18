import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase } from '../../test/db';
import type { DatabaseHandle } from '../../platform/db/client';
import { findings, resources, sources } from '../../platform/db/schema';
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

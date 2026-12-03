import { eq } from 'drizzle-orm';
import { findings, resources, sources } from '../platform/db/schema';
import { ingestSnapshot } from '../modules/findings/ingest';
import type { TestApp } from './app';

export const FIXTURE_REPO = 'acme/shop';

export async function seedVulnerability(
  ctx: TestApp,
  repoFullName: string | null = FIXTURE_REPO,
  details: Record<string, unknown> = {},
): Promise<{ findingId: string; resourceId: string }> {
  const [source] = await ctx.handle.db
    .insert(sources)
    .values({ type: 'coolify', name: 'main', baseUrl: 'https://c.example', secret: 'x' })
    .returning();
  await ingestSnapshot(ctx.handle.db, ctx.container.clock, source?.id ?? '', {
    scope: 'security',
    resources: [
      { externalId: 'shop', kind: 'application', name: 'Shop', repoFullName, gitBranch: 'main' },
    ],
    resourcesComplete: true,
    findings: [
      {
        resourceExternalId: 'shop',
        kind: 'vulnerability',
        fingerprint: 'vulnerability:shop:CVE-1',
        severity: 'high',
        title: 'lodash prototype pollution',
        summary: 'Upgrade lodash',
        details,
      },
    ],
    coverage: { vulnerability: ['shop'] },
    warnings: [],
  });
  const [finding] = await ctx.handle.db.select().from(findings);
  const [resource] = await ctx.handle.db
    .select()
    .from(resources)
    .where(eq(resources.externalId, 'shop'));
  return { findingId: finding?.id ?? '', resourceId: resource?.id ?? '' };
}

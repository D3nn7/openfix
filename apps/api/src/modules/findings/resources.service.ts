import type { Resource, ResourceKind } from '@openfix/shared';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { Database } from '../../platform/db/client';
import { findings, resources, sources } from '../../platform/db/schema';
import { notFound } from '../../platform/errors';
import { neededCondition, noFixCondition, type FindingPolicy } from './no-fix';

export interface RepoAccess {
  accessibleRepos(): Promise<Set<string> | null>;
}

export interface Fixability {
  fixable: boolean;
  reason: string | null;
}

export function assessFixability(
  resource: { repoFullName: string | null; excluded: boolean },
  accessible: Set<string> | null,
): Fixability {
  if (resource.excluded) return { fixable: false, reason: 'Excluded from fixes' };
  if (!resource.repoFullName) return { fixable: false, reason: 'No GitHub repository linked' };
  if (accessible === null) return { fixable: false, reason: 'GitHub App is not configured' };
  if (!accessible.has(resource.repoFullName.toLowerCase())) {
    return { fixable: false, reason: 'GitHub App is not installed on this repository' };
  }
  return { fixable: true, reason: null };
}

export class ResourcesService {
  constructor(
    private readonly db: Database,
    private readonly repoAccess: RepoAccess,
    private readonly policy: FindingPolicy,
  ) {}

  async list(): Promise<Resource[]> {
    const accessible = await this.repoAccess.accessibleRepos();
    const separate = await this.policy.separateNoFix();
    const rows = await this.db
      .select({
        resource: resources,
        sourceName: sources.name,
        openFindings: sql<number>`(
          select count(*)::int from ${findings}
          where ${findings.resourceId} = ${resources.id} and ${findings.status} = 'open'
            and ${neededCondition(separate)}
        )`,
        awaitingFix: sql<number>`(
          select count(*)::int from ${findings}
          where ${findings.resourceId} = ${resources.id} and ${findings.status} = 'open'
            and ${separate ? noFixCondition() : sql`false`}
        )`,
      })
      .from(resources)
      .innerJoin(sources, eq(sources.id, resources.sourceId))
      .where(ne(resources.status, 'removed'))
      .orderBy(resources.name);
    return rows.map((row) =>
      toDto(row.resource, row.sourceName, row.openFindings, row.awaitingFix, accessible),
    );
  }

  async get(id: string): Promise<typeof resources.$inferSelect> {
    const [row] = await this.db.select().from(resources).where(eq(resources.id, id)).limit(1);
    if (!row) throw notFound('Resource');
    return row;
  }

  async getDto(id: string): Promise<Resource> {
    const accessible = await this.repoAccess.accessibleRepos();
    const separate = await this.policy.separateNoFix();
    const [row] = await this.db
      .select({
        resource: resources,
        sourceName: sources.name,
        openFindings: sql<number>`(
          select count(*)::int from ${findings}
          where ${findings.resourceId} = ${resources.id} and ${findings.status} = 'open'
            and ${neededCondition(separate)}
        )`,
        awaitingFix: sql<number>`(
          select count(*)::int from ${findings}
          where ${findings.resourceId} = ${resources.id} and ${findings.status} = 'open'
            and ${separate ? noFixCondition() : sql`false`}
        )`,
      })
      .from(resources)
      .innerJoin(sources, eq(sources.id, resources.sourceId))
      .where(and(eq(resources.id, id)))
      .limit(1);
    if (!row) throw notFound('Resource');
    return toDto(row.resource, row.sourceName, row.openFindings, row.awaitingFix, accessible);
  }

  async update(
    id: string,
    patch: { excluded?: boolean; excludeReason?: string | null },
  ): Promise<Resource> {
    await this.get(id);
    const values: Partial<typeof resources.$inferInsert> = {};
    if (patch.excluded !== undefined) {
      values.excluded = patch.excluded;
      if (!patch.excluded) values.excludeReason = null;
    }
    if (patch.excludeReason !== undefined && patch.excluded !== false)
      values.excludeReason = patch.excludeReason;
    if (Object.keys(values).length > 0) {
      await this.db.update(resources).set(values).where(eq(resources.id, id));
    }
    return this.getDto(id);
  }
}

function toDto(
  row: typeof resources.$inferSelect,
  sourceName: string,
  openFindings: number,
  awaitingFix: number,
  accessible: Set<string> | null,
): Resource {
  const fixability = assessFixability(row, accessible);
  return {
    id: row.id,
    sourceId: row.sourceId,
    sourceName,
    externalId: row.externalId,
    kind: row.kind as ResourceKind,
    name: row.name,
    status: row.status,
    repoFullName: row.repoFullName,
    gitBranch: row.gitBranch,
    fixable: fixability.fixable,
    fixableReason: fixability.reason,
    excluded: row.excluded,
    excludeReason: row.excludeReason,
    openFindings,
    awaitingFix,
    lastSeenAt: row.lastSeenAt.toISOString(),
  };
}

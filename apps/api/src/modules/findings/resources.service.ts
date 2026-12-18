import type { Analysis, ImageCheck, Resource, ResourceKind } from '@openfix/shared';
import { eq, ne, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../platform/db/client';
import { findings, resources, sources } from '../../platform/db/schema';
import { notFound } from '../../platform/errors';
import type { AnalysisRepo } from '../analysis/analysis.repo';
import type { HardenedPolicy } from '../images/image-check.service';
import { readImageCheck } from '../images/image-check';
import { neededCondition, noFixCondition, type FindingPolicy } from './no-fix';

export interface RepoAccess {
  accessibleRepos(): Promise<Set<string> | null>;
  /** Accounts (lower case) the GitHub App is installed on but that are not allowed. */
  blockedAccounts(): Promise<Set<string>>;
}

export interface Fixability {
  fixable: boolean;
  reason: string | null;
}

export function assessFixability(
  resource: { repoFullName: string | null; excluded: boolean },
  accessible: Set<string> | null,
  blockedAccounts: ReadonlySet<string> = new Set(),
): Fixability {
  if (resource.excluded) return { fixable: false, reason: 'Excluded from fixes' };
  if (!resource.repoFullName) return { fixable: false, reason: 'No GitHub repository linked' };
  if (accessible === null) return { fixable: false, reason: 'GitHub App is not configured' };
  if (!accessible.has(resource.repoFullName.toLowerCase())) {
    const owner = (resource.repoFullName.split('/')[0] ?? '').toLowerCase();
    return {
      fixable: false,
      reason: blockedAccounts.has(owner)
        ? `${resource.repoFullName.split('/')[0]} is not allowed yet. Allow it under Settings > GitHub`
        : 'GitHub App is not installed on this repository',
    };
  }
  return { fixable: true, reason: null };
}

export class ResourcesService {
  constructor(
    private readonly db: Database,
    private readonly repoAccess: RepoAccess,
    private readonly policy: FindingPolicy,
    private readonly hardened: HardenedPolicy,
    private readonly analyses: Pick<AnalysisRepo, 'latestByResource'>,
  ) {}

  async list(): Promise<Resource[]> {
    return this.load(ne(resources.status, 'removed'));
  }

  async get(id: string): Promise<typeof resources.$inferSelect> {
    const [row] = await this.db.select().from(resources).where(eq(resources.id, id)).limit(1);
    if (!row) throw notFound('Resource');
    return row;
  }

  async getDto(id: string): Promise<Resource> {
    const [resource] = await this.load(eq(resources.id, id), id);
    if (!resource) throw notFound('Resource');
    return resource;
  }

  async update(
    id: string,
    patch: { excluded?: boolean; excludeReason?: string | null; analysisEnabled?: boolean },
  ): Promise<Resource> {
    await this.get(id);
    const values: Partial<typeof resources.$inferInsert> = {};
    if (patch.excluded !== undefined) {
      values.excluded = patch.excluded;
      if (!patch.excluded) values.excludeReason = null;
    }
    if (patch.excludeReason !== undefined && patch.excluded !== false)
      values.excludeReason = patch.excludeReason;
    if (patch.analysisEnabled !== undefined) values.analysisEnabled = patch.analysisEnabled;
    if (Object.keys(values).length > 0) {
      await this.db.update(resources).set(values).where(eq(resources.id, id));
    }
    return this.getDto(id);
  }

  private async load(where: SQL | undefined, onlyResource?: string): Promise<Resource[]> {
    const accessible = await this.repoAccess.accessibleRepos();
    const blocked = await this.repoAccess.blockedAccounts();
    const separate = await this.policy.separateNoFix();
    const registry = await this.hardened.hardenedRegistry();
    const analyses = await this.analyses.latestByResource(onlyResource);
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
      .where(where)
      .orderBy(resources.name);
    return rows.map((row) =>
      toDto(row.resource, {
        sourceName: row.sourceName,
        openFindings: row.openFindings,
        awaitingFix: row.awaitingFix,
        accessible,
        blocked,
        analysis: analyses.get(row.resource.id) ?? null,
        imageCheck:
          row.resource.kind === 'application'
            ? readImageCheck(row.resource.metadata, registry)
            : null,
      }),
    );
  }
}

function toDto(
  row: typeof resources.$inferSelect,
  extra: {
    sourceName: string;
    openFindings: number;
    awaitingFix: number;
    accessible: Set<string> | null;
    blocked: ReadonlySet<string>;
    analysis: Analysis | null;
    imageCheck: ImageCheck | null;
  },
): Resource {
  const fixability = assessFixability(row, extra.accessible, extra.blocked);
  return {
    id: row.id,
    sourceId: row.sourceId,
    sourceName: extra.sourceName,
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
    openFindings: extra.openFindings,
    awaitingFix: extra.awaitingFix,
    analysisEnabled: row.analysisEnabled,
    analysis: extra.analysis,
    imageCheck: extra.imageCheck,
    lastSeenAt: row.lastSeenAt.toISOString(),
  };
}

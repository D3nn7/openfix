import type {
  CheckStatus,
  CreateSourceInput,
  Source,
  SourceTestResult,
  SourceType,
  UpdateSourceInput,
} from '@openfix/shared';
import { eq } from 'drizzle-orm';
import type { SecretBox } from '../../platform/crypto/secretbox';
import type { Database } from '../../platform/db/client';
import { sources } from '../../platform/db/schema';
import { errorMessage, notFound } from '../../platform/errors';
import { describeCoolifyError, normalizeCoolifyBaseUrl } from './coolify/coolify.client';
import type { SourceRegistry } from './registry';
import type { DeploymentContext, IssueSource } from './source';

export type SourceRow = typeof sources.$inferSelect;

export class SourcesService {
  constructor(
    private readonly db: Database,
    private readonly box: SecretBox,
    private readonly registry: SourceRegistry,
  ) {}

  async list(): Promise<Source[]> {
    const rows = await this.db.select().from(sources).orderBy(sources.createdAt);
    return rows.map(toDto);
  }

  async listEnabledRows(): Promise<SourceRow[]> {
    return this.db.select().from(sources).where(eq(sources.enabled, true));
  }

  async getRow(id: string): Promise<SourceRow> {
    const [row] = await this.db.select().from(sources).where(eq(sources.id, id)).limit(1);
    if (!row) throw notFound('Source');
    return row;
  }

  async create(input: CreateSourceInput): Promise<Source> {
    const [row] = await this.db
      .insert(sources)
      .values({
        type: input.type,
        name: input.name,
        baseUrl: normalizeCoolifyBaseUrl(input.baseUrl),
        secret: this.box.seal(input.token),
        enabled: input.enabled,
      })
      .returning();
    if (!row) throw new Error('Source insert returned no row');
    return toDto(row);
  }

  async update(id: string, input: UpdateSourceInput): Promise<Source> {
    await this.getRow(id);
    const patch: Partial<typeof sources.$inferInsert> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.baseUrl !== undefined) patch.baseUrl = normalizeCoolifyBaseUrl(input.baseUrl);
    if (input.enabled !== undefined) patch.enabled = input.enabled;
    if (input.token !== undefined) patch.secret = this.box.seal(input.token);
    if (Object.keys(patch).length > 0) {
      await this.db.update(sources).set(patch).where(eq(sources.id, id));
    }
    return toDto(await this.getRow(id));
  }

  async remove(id: string): Promise<void> {
    await this.getRow(id);
    await this.db.delete(sources).where(eq(sources.id, id));
  }

  createIssueSource(row: SourceRow): IssueSource {
    return this.registry.create(row.type as SourceType, {
      baseUrl: row.baseUrl,
      token: this.box.open(row.secret),
    });
  }

  /** How a resource is deployed, when its source can tell; null for sources that cannot. */
  async describe(resource: {
    sourceId: string;
    externalId: string;
  }): Promise<DeploymentContext | null> {
    const source = this.createIssueSource(await this.getRow(resource.sourceId));
    return (await source.describeDeployment?.(resource.externalId)) ?? null;
  }

  async test(input: {
    type: SourceType;
    baseUrl: string;
    token: string;
  }): Promise<SourceTestResult> {
    try {
      const source = this.registry.create(input.type, {
        baseUrl: normalizeCoolifyBaseUrl(input.baseUrl),
        token: input.token,
      });
      const info = await source.testConnection();
      return {
        ok: true,
        message:
          info.resourceCount === null
            ? 'Connected'
            : `Connected, ${info.resourceCount} resources found`,
        version: info.version,
        resourceCount: info.resourceCount,
      };
    } catch (error) {
      const message = input.type === 'coolify' ? describeCoolifyError(error) : errorMessage(error);
      return { ok: false, message, version: null, resourceCount: null };
    }
  }

  async recordCheck(
    id: string,
    scope: 'health' | 'security',
    outcome: { status: CheckStatus; error: string | null; at: Date },
  ): Promise<void> {
    await this.db
      .update(sources)
      .set({
        ...(scope === 'health'
          ? { lastHealthCheckAt: outcome.at }
          : { lastSecurityCheckAt: outcome.at }),
        lastCheckAt: outcome.at,
        lastCheckStatus: outcome.status,
        lastError: outcome.error,
      })
      .where(eq(sources.id, id));
  }

  async markFailureNotified(id: string, at: Date): Promise<void> {
    await this.db.update(sources).set({ lastFailureNotifiedAt: at }).where(eq(sources.id, id));
  }
}

export function toDto(row: SourceRow): Source {
  return {
    id: row.id,
    type: row.type as SourceType,
    name: row.name,
    baseUrl: row.baseUrl,
    enabled: row.enabled,
    hasToken: row.secret.length > 0,
    lastCheckAt: row.lastCheckAt?.toISOString() ?? null,
    lastCheckStatus: (row.lastCheckStatus as CheckStatus | null) ?? null,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
  };
}

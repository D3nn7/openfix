import type { Analysis, AnalysisStatus } from '@openfix/shared';
import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Clock } from '../../platform/clock';
import type { Database } from '../../platform/db/client';
import { resourceAnalyses } from '../../platform/db/schema';
import { notFound } from '../../platform/errors';

export type AnalysisRow = typeof resourceAnalyses.$inferSelect;

const ACTIVE: AnalysisStatus[] = ['queued', 'running'];

export function toAnalysis(row: AnalysisRow): Analysis {
  return {
    id: row.id,
    resourceId: row.resourceId,
    status: row.status as AnalysisStatus,
    trigger: row.trigger === 'manual' ? 'manual' : 'update',
    summary: row.summary,
    error: row.error,
    findingCount: row.findingCount,
    fixable: row.fixable,
    blocked: row.blocked,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

export class AnalysisRepo {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async create(input: {
    resourceId: string;
    trigger: 'update' | 'manual';
    inputHash: string;
    findingCount: number;
  }): Promise<AnalysisRow> {
    const [row] = await this.db.insert(resourceAnalyses).values(input).returning();
    if (!row) throw new Error('Analysis insert returned no row');
    return row;
  }

  async get(id: string): Promise<AnalysisRow> {
    const [row] = await this.db.select().from(resourceAnalyses).where(eq(resourceAnalyses.id, id));
    if (!row) throw notFound('Analysis');
    return row;
  }

  async update(id: string, patch: Partial<typeof resourceAnalyses.$inferInsert>): Promise<void> {
    await this.db.update(resourceAnalyses).set(patch).where(eq(resourceAnalyses.id, id));
  }

  async finish(
    id: string,
    patch: Pick<AnalysisRow, 'status'> &
      Partial<Pick<AnalysisRow, 'summary' | 'error' | 'fixable' | 'blocked'>>,
  ): Promise<void> {
    await this.update(id, { ...patch, finishedAt: this.clock() });
  }

  /** Analyses created since `since`, newest first. */
  async recentRows(since: Date, limit: number): Promise<AnalysisRow[]> {
    return this.db
      .select()
      .from(resourceAnalyses)
      .where(gte(resourceAnalyses.createdAt, since))
      .orderBy(desc(resourceAnalyses.createdAt))
      .limit(limit);
  }

  /** The newest finished analysis of an application that started before `before`. */
  async latestCompletedBefore(resourceId: string, before: Date): Promise<AnalysisRow | null> {
    const [row] = await this.db
      .select()
      .from(resourceAnalyses)
      .where(
        and(
          eq(resourceAnalyses.resourceId, resourceId),
          eq(resourceAnalyses.status, 'completed'),
          lt(resourceAnalyses.createdAt, before),
        ),
      )
      .orderBy(desc(resourceAnalyses.createdAt))
      .limit(1);
    return row ?? null;
  }

  async latestRow(resourceId: string): Promise<AnalysisRow | null> {
    const [row] = await this.db
      .select()
      .from(resourceAnalyses)
      .where(eq(resourceAnalyses.resourceId, resourceId))
      .orderBy(desc(resourceAnalyses.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** The newest analysis of every application, keyed by application id. */
  async latestByResource(resourceId?: string): Promise<Map<string, Analysis>> {
    const newest = sql`(
      select distinct on (resource_id) id from ${resourceAnalyses}
      ${resourceId ? sql`where resource_id = ${resourceId}` : sql``}
      order by resource_id, created_at desc
    )`;
    const rows = await this.db
      .select()
      .from(resourceAnalyses)
      .where(inArray(resourceAnalyses.id, newest));
    return new Map(rows.map((row) => [row.resourceId, toAnalysis(row)]));
  }

  async hasActive(resourceId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: resourceAnalyses.id })
      .from(resourceAnalyses)
      .where(
        and(eq(resourceAnalyses.resourceId, resourceId), inArray(resourceAnalyses.status, ACTIVE)),
      )
      .limit(1);
    return Boolean(row);
  }

  /** True when an analysis whose id starts with `prefix` is queued or running. */
  async isActiveByPrefix(prefix: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: resourceAnalyses.id })
      .from(resourceAnalyses)
      .where(
        and(
          sql`${resourceAnalyses.id}::text like ${`${prefix.replace(/[%_\\]/g, '')}%`}`,
          inArray(resourceAnalyses.status, ACTIVE),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** Analyses that never finished (worker restart) must not block the next one forever. */
  async failStale(olderThan: Date): Promise<number> {
    const rows = await this.db
      .update(resourceAnalyses)
      .set({ status: 'failed', error: 'Interrupted', finishedAt: this.clock() })
      .where(
        and(inArray(resourceAnalyses.status, ACTIVE), lt(resourceAnalyses.createdAt, olderThan)),
      )
      .returning({ id: resourceAnalyses.id });
    return rows.length;
  }
}

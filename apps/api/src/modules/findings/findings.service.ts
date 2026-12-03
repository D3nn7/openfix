import type { Finding, FindingKind, FindingQuery, FindingStatus, Severity } from '@openfix/shared';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { Clock } from '../../platform/clock';
import type { Database } from '../../platform/db/client';
import { findings, fixRunFindings, fixRuns, resources, sources } from '../../platform/db/schema';
import { conflict, notFound } from '../../platform/errors';
import type { SourceSnapshot } from '../sources/source';
import { ingestSnapshot, type IngestResult } from './ingest';

const OPEN_RUN_STATUSES = sql`('queued', 'provisioning', 'running', 'finalizing', 'awaiting_approval', 'waiting')`;

export class FindingsService {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  ingest(sourceId: string, snapshot: SourceSnapshot): Promise<IngestResult> {
    return ingestSnapshot(this.db, this.clock, sourceId, snapshot);
  }

  async list(query: FindingQuery): Promise<Finding[]> {
    const conditions: SQL[] = [eq(findings.status, query.status ?? 'open')];
    if (query.severity) conditions.push(eq(findings.severity, query.severity));
    if (query.resourceId) conditions.push(eq(findings.resourceId, query.resourceId));
    if (query.kind) conditions.push(eq(findings.kind, query.kind));
    const rows = await this.baseQuery()
      .where(and(...conditions))
      .orderBy(
        sql`case ${findings.severity} when 'critical' then 4 when 'high' then 3 when 'medium' then 2 when 'low' then 1 else 0 end desc`,
        desc(findings.lastSeenAt),
      )
      .limit(query.limit);
    return rows.map(toDto);
  }

  async get(id: string): Promise<Finding> {
    const [row] = await this.baseQuery().where(eq(findings.id, id)).limit(1);
    if (!row) throw notFound('Finding');
    return toDto(row);
  }

  async getMany(ids: string[]): Promise<Finding[]> {
    const rows = await this.baseQuery().where(sql`${findings.id} in ${ids}`);
    return rows.map(toDto);
  }

  async setStatus(
    id: string,
    status: Extract<FindingStatus, 'open' | 'ignored'>,
  ): Promise<Finding> {
    const finding = await this.get(id);
    if (finding.status === 'resolved') throw conflict('Resolved findings cannot be changed');
    await this.db.update(findings).set({ status }).where(eq(findings.id, id));
    return this.get(id);
  }

  async openCountsBySeverity(): Promise<Record<Severity, number>> {
    const rows = await this.db
      .select({ severity: findings.severity, count: sql<number>`count(*)::int` })
      .from(findings)
      .innerJoin(resources, eq(resources.id, findings.resourceId))
      .where(and(eq(findings.status, 'open'), eq(resources.excluded, false)))
      .groupBy(findings.severity);
    const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
    for (const row of rows) counts[row.severity as Severity] = row.count;
    return counts;
  }

  private baseQuery() {
    return this.db
      .select({
        id: findings.id,
        sourceId: findings.sourceId,
        sourceName: sources.name,
        resourceId: findings.resourceId,
        resourceName: resources.name,
        kind: findings.kind,
        severity: findings.severity,
        status: findings.status,
        title: findings.title,
        summary: findings.summary,
        details: findings.details,
        firstSeenAt: findings.firstSeenAt,
        lastSeenAt: findings.lastSeenAt,
        resolvedAt: findings.resolvedAt,
        activeRunId: sql<string | null>`(
          select fr.id from ${fixRunFindings} frf
          join ${fixRuns} fr on fr.id = frf.run_id
          where frf.finding_id = ${findings.id} and fr.status in ${OPEN_RUN_STATUSES}
          order by fr.created_at desc limit 1
        )`,
      })
      .from(findings)
      .innerJoin(resources, eq(resources.id, findings.resourceId))
      .innerJoin(sources, eq(sources.id, findings.sourceId));
  }
}

interface FindingJoinRow {
  id: string;
  sourceId: string;
  sourceName: string;
  resourceId: string;
  resourceName: string;
  kind: string;
  severity: string;
  status: string;
  title: string;
  summary: string;
  details: Record<string, unknown>;
  firstSeenAt: Date;
  lastSeenAt: Date;
  resolvedAt: Date | null;
  activeRunId: string | null;
}

function toDto(row: FindingJoinRow): Finding {
  return {
    id: row.id,
    sourceId: row.sourceId,
    sourceName: row.sourceName,
    resourceId: row.resourceId,
    resourceName: row.resourceName,
    kind: row.kind as FindingKind,
    severity: row.severity as Severity,
    status: row.status as FindingStatus,
    title: row.title,
    summary: row.summary,
    details: row.details,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    activeRunId: row.activeRunId,
  };
}

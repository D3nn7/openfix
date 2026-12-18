import type {
  BulkFindingAction,
  BulkFindingResult,
  Finding,
  FindingFixability,
  FindingKind,
  FindingQuery,
  FindingStatus,
  Severity,
} from '@openfix/shared';
import { and, desc, eq, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { Clock } from '../../platform/clock';
import type { Database } from '../../platform/db/client';
import {
  findingAssessments,
  findings,
  fixRunFindings,
  fixRuns,
  resources,
  sources,
} from '../../platform/db/schema';
import { conflict, notFound } from '../../platform/errors';
import type { SourceSnapshot } from '../sources/source';
import { ingestSnapshot, type IngestResult } from './ingest';
import {
  blockedCondition,
  isNoFix,
  neededCondition,
  noFixCondition,
  upstreamNoFixCondition,
  type FindingPolicy,
} from './no-fix';

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN_RUN_STATUSES = sql`('queued', 'provisioning', 'running', 'finalizing', 'awaiting_approval', 'waiting')`;

export class FindingsService {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
    private readonly policy: FindingPolicy,
  ) {}

  ingest(sourceId: string, snapshot: SourceSnapshot): Promise<IngestResult> {
    return ingestSnapshot(this.db, this.clock, sourceId, snapshot);
  }

  async list(query: FindingQuery): Promise<Finding[]> {
    const conditions: SQL[] = [eq(findings.status, query.status ?? 'open')];
    if (query.severity) conditions.push(eq(findings.severity, query.severity));
    if (query.resourceId) conditions.push(eq(findings.resourceId, query.resourceId));
    if (query.kind) conditions.push(eq(findings.kind, query.kind));
    const separate = await this.policy.separateNoFix();
    if (query.awaitingFix !== undefined) {
      if (query.awaitingFix) conditions.push(separate ? noFixCondition() : sql`false`);
      else conditions.push(neededCondition(separate));
    }
    const rows = await this.baseQuery()
      .where(and(...conditions))
      .orderBy(
        sql`case ${findings.severity} when 'critical' then 4 when 'high' then 3 when 'medium' then 2 when 'low' then 1 else 0 end desc`,
        desc(findings.lastSeenAt),
      )
      .limit(query.limit);
    return rows.map((row) => toDto(row, separate));
  }

  async get(id: string): Promise<Finding> {
    const [row] = await this.baseQuery().where(eq(findings.id, id)).limit(1);
    if (!row) throw notFound('Finding');
    return toDto(row, await this.policy.separateNoFix());
  }

  async getMany(ids: string[]): Promise<Finding[]> {
    if (ids.length === 0) return [];
    const rows = await this.baseQuery().where(inArray(findings.id, ids));
    const separate = await this.policy.separateNoFix();
    return rows.map((row) => toDto(row, separate));
  }

  /** Forgets what is known about fixing a finding so the next analysis or run looks at it again. */
  async resetFixability(id: string): Promise<Finding> {
    await this.get(id);
    await this.db.delete(findingAssessments).where(eq(findingAssessments.findingId, id));
    return this.get(id);
  }

  async setStatus(
    id: string,
    status: Extract<FindingStatus, 'open' | 'ignored'>,
  ): Promise<Finding> {
    const finding = await this.get(id);
    if (finding.status === 'resolved') throw conflict('Resolved findings cannot be changed');
    await this.db.update(findings).set({ status, mutedUntil: null }).where(eq(findings.id, id));
    return this.get(id);
  }

  /**
   * Ignore, mute or reopen many findings at once. Findings that cannot take the action (unknown,
   * resolved, already in the target state) are skipped instead of failing the whole batch.
   */
  async bulk(request: BulkFindingAction): Promise<BulkFindingResult> {
    const ids = [...new Set(request.ids)];
    let changed: Array<{ id: string }>;
    switch (request.action) {
      case 'ignore':
        changed = await this.db
          .update(findings)
          .set({ status: 'ignored', mutedUntil: null })
          .where(and(inArray(findings.id, ids), inArray(findings.status, ['open', 'muted'])))
          .returning({ id: findings.id });
        break;
      case 'mute':
        changed = await this.db
          .update(findings)
          .set({
            status: 'muted',
            mutedUntil: new Date(this.clock().getTime() + request.days * DAY_MS),
          })
          .where(and(inArray(findings.id, ids), inArray(findings.status, ['open', 'muted'])))
          .returning({ id: findings.id });
        break;
      case 'reopen':
        changed = await this.db
          .update(findings)
          .set({ status: 'open', mutedUntil: null })
          .where(and(inArray(findings.id, ids), inArray(findings.status, ['ignored', 'muted'])))
          .returning({ id: findings.id });
        break;
    }
    return { updated: changed.length, skipped: ids.length - changed.length };
  }

  /** Muted findings whose time is up become open again. Returns how many came back. */
  async unmuteExpired(): Promise<number> {
    const rows = await this.db
      .update(findings)
      .set({ status: 'open', mutedUntil: null })
      .where(and(eq(findings.status, 'muted'), lte(findings.mutedUntil, this.clock())))
      .returning({ id: findings.id });
    return rows.length;
  }

  /** Open findings per severity. Vulnerabilities waiting for an upstream fix are left out. */
  async openCountsBySeverity(): Promise<Record<Severity, number>> {
    const separate = await this.policy.separateNoFix();
    const rows = await this.db
      .select({ severity: findings.severity, count: sql<number>`count(*)::int` })
      .from(findings)
      .innerJoin(resources, eq(resources.id, findings.resourceId))
      .where(
        and(eq(findings.status, 'open'), eq(resources.excluded, false), neededCondition(separate)),
      )
      .groupBy(findings.severity);
    const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
    for (const row of rows) counts[row.severity as Severity] = row.count;
    return counts;
  }

  /** Open vulnerabilities that cannot be fixed now, by reason; all 0 while the setting is off. */
  async notFixableCounts(): Promise<{ noUpstreamFix: number; blocked: number }> {
    if (!(await this.policy.separateNoFix())) return { noUpstreamFix: 0, blocked: 0 };
    const count = async (condition: SQL): Promise<number> => {
      const [row] = await this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(findings)
        .innerJoin(resources, eq(resources.id, findings.resourceId))
        .where(and(eq(findings.status, 'open'), eq(resources.excluded, false), condition));
      return row?.count ?? 0;
    };
    const noUpstreamFix = await count(upstreamNoFixCondition());
    const blocked = await count(sql`(${blockedCondition()} and not ${upstreamNoFixCondition()})`);
    return { noUpstreamFix, blocked };
  }

  /** Open vulnerabilities that cannot be fixed now; 0 while the setting is off. */
  async awaitingFixCount(): Promise<number> {
    const counts = await this.notFixableCounts();
    return counts.noUpstreamFix + counts.blocked;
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
        mutedUntil: findings.mutedUntil,
        verdict: findingAssessments.verdict,
        verdictReason: findingAssessments.reason,
        verdictPlan: findingAssessments.plan,
        verdictSource: findingAssessments.source,
        activeRunId: sql<string | null>`(
          select fr.id from ${fixRunFindings} frf
          join ${fixRuns} fr on fr.id = frf.run_id
          where frf.finding_id = ${findings.id} and fr.status in ${OPEN_RUN_STATUSES}
          order by fr.created_at desc limit 1
        )`,
      })
      .from(findings)
      .innerJoin(resources, eq(resources.id, findings.resourceId))
      .innerJoin(sources, eq(sources.id, findings.sourceId))
      .leftJoin(findingAssessments, eq(findingAssessments.findingId, findings.id));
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
  mutedUntil: Date | null;
  activeRunId: string | null;
  verdict: string | null;
  verdictReason: string | null;
  verdictPlan: string | null;
  verdictSource: string | null;
}

function fixabilityOf(row: FindingJoinRow): FindingFixability {
  if (isNoFix(row.kind, row.details)) {
    return {
      state: 'no_upstream_fix',
      reason: 'No fixed version has been released yet',
      plan: null,
      source: 'upstream',
    };
  }
  const source = row.verdictSource === 'run' ? 'run' : 'analysis';
  if (row.kind === 'vulnerability' && row.verdict === 'blocked') {
    return { state: 'blocked', reason: row.verdictReason, plan: row.verdictPlan, source };
  }
  if (row.kind === 'vulnerability' && row.verdict === 'fixable') {
    return { state: 'fixable', reason: row.verdictReason, plan: row.verdictPlan, source };
  }
  return { state: 'unknown', reason: null, plan: null, source: null };
}

function toDto(row: FindingJoinRow, separateNoFix: boolean): Finding {
  const fixability = fixabilityOf(row);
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
    mutedUntil: row.mutedUntil?.toISOString() ?? null,
    awaitingFix:
      separateNoFix && (fixability.state === 'no_upstream_fix' || fixability.state === 'blocked'),
    fixability,
    activeRunId: row.activeRunId,
  };
}

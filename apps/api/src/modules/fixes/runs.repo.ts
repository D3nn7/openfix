import {
  PLATFORM_AUTHORS,
  runEventSchema,
  type Run,
  type RunEvent,
  type RunEventRecord,
  type RunStatus,
  type SandboxState,
} from '@openfix/shared';
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lt, notInArray, sql } from 'drizzle-orm';
import type { Clock } from '../../platform/clock';
import type { Database } from '../../platform/db/client';
import { fixRunFindings, fixRuns, resources, runEvents } from '../../platform/db/schema';
import { notFound } from '../../platform/errors';

export type RunRow = typeof fixRuns.$inferSelect;
type RunInsert = typeof fixRuns.$inferInsert;

const ACTIVE_STATUSES: RunStatus[] = ['queued', 'provisioning', 'running', 'finalizing'];

export class RunsRepo {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async create(values: RunInsert, findingIds: string[]): Promise<RunRow> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(fixRuns).values(values).returning();
      if (!row) throw new Error('Run insert returned no row');
      await tx
        .insert(fixRunFindings)
        .values(findingIds.map((findingId) => ({ runId: row.id, findingId })));
      return row;
    });
  }

  async get(id: string): Promise<RunRow> {
    const [row] = await this.db.select().from(fixRuns).where(eq(fixRuns.id, id)).limit(1);
    if (!row) throw notFound('Run');
    return row;
  }

  async update(id: string, patch: Partial<RunInsert>): Promise<RunRow> {
    const [row] = await this.db.update(fixRuns).set(patch).where(eq(fixRuns.id, id)).returning();
    if (!row) throw notFound('Run');
    return row;
  }

  async list(limit: number): Promise<Run[]> {
    const rows = await this.db
      .select({ run: fixRuns, resourceName: resources.name })
      .from(fixRuns)
      .innerJoin(resources, eq(resources.id, fixRuns.resourceId))
      .orderBy(desc(fixRuns.createdAt))
      .limit(limit);
    const links = await this.findingIdsOfMany(rows.map((row) => row.run.id));
    return rows.map((row) => toRunDto(row.run, row.resourceName, links.get(row.run.id) ?? []));
  }

  /** Runs created since `since`, newest first. */
  async listSince(since: Date, limit: number): Promise<Run[]> {
    const rows = await this.db
      .select({ run: fixRuns, resourceName: resources.name })
      .from(fixRuns)
      .innerJoin(resources, eq(resources.id, fixRuns.resourceId))
      .where(gte(fixRuns.createdAt, since))
      .orderBy(desc(fixRuns.createdAt))
      .limit(limit);
    const links = await this.findingIdsOfMany(rows.map((row) => row.run.id));
    return rows.map((row) => toRunDto(row.run, row.resourceName, links.get(row.run.id) ?? []));
  }

  async getDto(id: string): Promise<Run> {
    const [row] = await this.db
      .select({ run: fixRuns, resourceName: resources.name })
      .from(fixRuns)
      .innerJoin(resources, eq(resources.id, fixRuns.resourceId))
      .where(eq(fixRuns.id, id))
      .limit(1);
    if (!row) throw notFound('Run');
    const links = await this.findingIdsOfMany([id]);
    return toRunDto(row.run, row.resourceName, links.get(id) ?? []);
  }

  async findingIdsOf(runId: string): Promise<string[]> {
    return (await this.findingIdsOfMany([runId])).get(runId) ?? [];
  }

  async findingIdsOfMany(runIds: string[]): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (runIds.length === 0) return map;
    const rows = await this.db
      .select()
      .from(fixRunFindings)
      .where(inArray(fixRunFindings.runId, runIds));
    for (const row of rows) map.set(row.runId, [...(map.get(row.runId) ?? []), row.findingId]);
    return map;
  }

  async appendEvent(runId: string, event: RunEvent): Promise<number> {
    const { type, ...payload } = event;
    const [row] = await this.db
      .insert(runEvents)
      .values({ runId, type, payload: payload as Record<string, unknown> })
      .returning({ id: runEvents.id });
    return row?.id ?? 0;
  }

  async eventsAfter(runId: string, afterId: number, limit: number): Promise<RunEventRecord[]> {
    const rows = await this.db
      .select()
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), gt(runEvents.id, afterId)))
      .orderBy(asc(runEvents.id))
      .limit(limit);
    const records: RunEventRecord[] = [];
    for (const row of rows) {
      const parsed = runEventSchema.safeParse({ type: row.type, ...row.payload });
      if (parsed.success) {
        records.push({
          id: row.id,
          runId: row.runId,
          createdAt: row.createdAt.toISOString(),
          event: parsed.data,
        });
      }
    }
    return records;
  }

  /** Every event of a run with its id and time, oldest first. */
  async allEventRecords(runId: string): Promise<RunEventRecord[]> {
    const records: RunEventRecord[] = [];
    for (let after = 0; ;) {
      const batch = await this.eventsAfter(runId, after, 500);
      records.push(...batch);
      if (batch.length < 500) break;
      after = batch[batch.length - 1]?.id ?? after;
    }
    return records;
  }

  async allEvents(runId: string): Promise<{ events: RunEvent[]; lastId: number }> {
    const events: RunEvent[] = [];
    let lastId = 0;
    for (;;) {
      const batch = await this.eventsAfter(runId, lastId, 500);
      if (batch.length === 0) break;
      for (const record of batch) events.push(record.event);
      lastId = batch[batch.length - 1]?.id ?? lastId;
      if (batch.length < 500) break;
    }
    const [row] = await this.db
      .select({ max: sql<number>`coalesce(max(${runEvents.id}), 0)::int` })
      .from(runEvents)
      .where(eq(runEvents.runId, runId));
    return { events, lastId: row?.max ?? lastId };
  }

  async humanMessagesAfter(
    runId: string,
    cursor: number,
  ): Promise<Array<{ id: number; text: string }>> {
    const rows = await this.db
      .select({ id: runEvents.id, payload: runEvents.payload })
      .from(runEvents)
      .where(
        and(
          eq(runEvents.runId, runId),
          gt(runEvents.id, cursor),
          eq(runEvents.type, 'user'),
          notInArray(sql`${runEvents.payload}->>'author'`, [...PLATFORM_AUTHORS]),
        ),
      )
      .orderBy(asc(runEvents.id));
    return rows.map((row) => ({ id: row.id, text: String(row.payload['text'] ?? '') }));
  }

  async addUsage(runId: string, inputTokens: number, outputTokens: number): Promise<void> {
    await this.db
      .update(fixRuns)
      .set({
        inputTokens: sql`${fixRuns.inputTokens} + ${inputTokens}`,
        outputTokens: sql`${fixRuns.outputTokens} + ${outputTokens}`,
      })
      .where(eq(fixRuns.id, runId));
  }

  async activeRunForResource(resourceId: string): Promise<RunRow | null> {
    const [row] = await this.db
      .select()
      .from(fixRuns)
      .where(
        and(
          eq(fixRuns.resourceId, resourceId),
          inArray(fixRuns.status, [...ACTIVE_STATUSES, 'awaiting_approval', 'waiting']),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** Runs whose pull request has not been seen as merged or closed yet. */
  async withOpenPullRequest(limit: number): Promise<RunRow[]> {
    return this.db
      .select()
      .from(fixRuns)
      .where(and(eq(fixRuns.status, 'completed'), isNotNull(fixRuns.prNumber)))
      .orderBy(desc(fixRuns.createdAt))
      .limit(limit);
  }

  async countActive(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(fixRuns)
      .where(inArray(fixRuns.status, ACTIVE_STATUSES));
    return row?.count ?? 0;
  }

  async countAutoSince(since: Date): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(fixRuns)
      .where(and(eq(fixRuns.trigger, 'auto'), gt(fixRuns.createdAt, since)));
    return row?.count ?? 0;
  }

  async expiredSandboxes(now: Date): Promise<RunRow[]> {
    return this.db
      .select()
      .from(fixRuns)
      .where(
        and(
          eq(fixRuns.sandboxState, 'active'),
          lt(fixRuns.sandboxExpiresAt, now),
          sql`${fixRuns.status} not in ('queued', 'provisioning', 'running', 'finalizing')`,
        ),
      );
  }

  async runsWithActiveSandbox(): Promise<RunRow[]> {
    return this.db.select().from(fixRuns).where(eq(fixRuns.sandboxState, 'active'));
  }

  async blockedFindingIds(since: Date, failedSince: Date): Promise<Set<string>> {
    const rows = await this.db
      .select({
        findingId: fixRunFindings.findingId,
        status: fixRuns.status,
        createdAt: fixRuns.createdAt,
      })
      .from(fixRunFindings)
      .innerJoin(fixRuns, eq(fixRuns.id, fixRunFindings.runId))
      .where(gt(fixRuns.createdAt, failedSince < since ? failedSince : since));
    const blocked = new Set<string>();
    for (const row of rows) {
      const failed = row.status === 'failed' || row.status === 'cancelled';
      if (failed ? row.createdAt > failedSince : row.createdAt > since) blocked.add(row.findingId);
    }
    return blocked;
  }

  now(): Date {
    return this.clock();
  }
}

export function toRunDto(row: RunRow, resourceName: string, findingIds: string[]): Run {
  return {
    id: row.id,
    status: row.status as RunStatus,
    trigger: row.trigger === 'auto' ? 'auto' : 'manual',
    resourceId: row.resourceId,
    resourceName,
    repoFullName: row.repoFullName,
    baseBranch: row.baseBranch,
    workBranch: row.workBranch,
    prUrl: row.prUrl,
    prNumber: row.prNumber,
    summary: row.summary,
    error: row.error,
    sandbox: {
      state: row.sandboxState as SandboxState,
      name: row.sandboxName,
      expiresAt: row.sandboxExpiresAt?.toISOString() ?? null,
    },
    findingIds,
    usage: { inputTokens: row.inputTokens, outputTokens: row.outputTokens },
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import type { Clock } from '../clock';
import type { Database } from '../db/client';
import { jobs } from '../db/schema';
import { rowsOf } from '../db/rows';

export interface Job {
  id: number;
  type: string;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
}

export interface EnqueueOptions {
  runAt?: Date;
  dedupeKey?: string;
  maxAttempts?: number;
}

interface ClaimedRow {
  id: number | string;
  type: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

export class JobQueue {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async enqueue(
    type: string,
    payload: Record<string, unknown>,
    options: EnqueueOptions = {},
  ): Promise<boolean> {
    const inserted = await this.db
      .insert(jobs)
      .values({
        type,
        payload,
        dedupeKey: options.dedupeKey ?? null,
        maxAttempts: options.maxAttempts ?? 1,
        runAt: options.runAt ?? this.clock(),
      })
      .onConflictDoNothing()
      .returning({ id: jobs.id });
    return inserted.length > 0;
  }

  async claim(types: string[]): Promise<Job | null> {
    if (types.length === 0) return null;
    const now = this.clock().toISOString();
    const typeList = sql.join(
      types.map((type) => sql`${type}`),
      sql`, `,
    );
    const result = await this.db.execute(sql`
      update jobs
      set status = 'running', locked_at = ${now}::timestamptz, attempts = attempts + 1
      where id = (
        select id from jobs
        where status = 'queued' and run_at <= ${now}::timestamptz and type in (${typeList})
        order by run_at, id
        for update skip locked
        limit 1
      )
      returning id, type, payload, attempts, max_attempts
    `);
    const [row] = rowsOf<ClaimedRow>(result);
    if (!row) return null;
    return {
      id: Number(row.id),
      type: row.type,
      payload: row.payload,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
    };
  }

  async heartbeat(id: number): Promise<void> {
    await this.db.update(jobs).set({ lockedAt: this.clock() }).where(eq(jobs.id, id));
  }

  async complete(id: number): Promise<void> {
    await this.db
      .update(jobs)
      .set({ status: 'done', finishedAt: this.clock(), lockedAt: null })
      .where(eq(jobs.id, id));
  }

  async fail(job: Job, error: string, retryDelayMs = 30_000): Promise<void> {
    const exhausted = job.attempts >= job.maxAttempts;
    await this.db
      .update(jobs)
      .set(
        exhausted
          ? { status: 'failed', lastError: error, finishedAt: this.clock(), lockedAt: null }
          : {
              status: 'queued',
              lastError: error,
              lockedAt: null,
              runAt: new Date(this.clock().getTime() + retryDelayMs),
            },
      )
      .where(eq(jobs.id, job.id));
  }

  async requeueStale(olderThanMs: number): Promise<number> {
    const threshold = new Date(this.clock().getTime() - olderThanMs);
    const rows = await this.db
      .update(jobs)
      .set({ status: 'queued', lockedAt: null })
      .where(and(eq(jobs.status, 'running'), lt(jobs.lockedAt, threshold)))
      .returning({ id: jobs.id });
    return rows.length;
  }

  async countRunning(types: string[]): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(jobs)
      .where(and(eq(jobs.status, 'running'), inArray(jobs.type, types)));
    return row?.count ?? 0;
  }

  async prune(olderThanMs: number): Promise<void> {
    const threshold = new Date(this.clock().getTime() - olderThanMs);
    await this.db
      .delete(jobs)
      .where(and(inArray(jobs.status, ['done', 'failed']), lt(jobs.finishedAt, threshold)));
  }
}

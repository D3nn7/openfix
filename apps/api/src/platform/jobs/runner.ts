import { errorMessage } from '../errors';
import type { Logger } from '../logger';
import type { Job, JobQueue } from './queue';

export interface JobHandlerSpec {
  handle(job: Job): Promise<void>;
  concurrency(): number | Promise<number>;
  retryDelayMs?: number;
}

export interface JobRunnerOptions {
  queue: JobQueue;
  handlers: Record<string, JobHandlerSpec>;
  logger: Logger;
  pollMs?: number;
  heartbeatMs?: number;
  staleMs?: number;
}

export class JobRunner {
  private readonly active = new Map<string, Set<Promise<void>>>();
  private timer: NodeJS.Timeout | null = null;
  private current: Promise<void> | null = null;
  private stopped = true;
  private lastReap = 0;

  constructor(private readonly options: JobRunnerOptions) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    const pollMs = this.options.pollMs ?? 1000;
    this.timer = setInterval(() => void this.tick(), pollMs);
    void this.tick();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.current;
    const pending = [...this.active.values()].flatMap((set) => [...set]);
    await Promise.allSettled(pending);
  }

  tick(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.current ??= this.runTick().finally(() => {
      this.current = null;
    });
    return this.current;
  }

  private async runTick(): Promise<void> {
    try {
      await this.reapStale();
      for (const [type, spec] of Object.entries(this.options.handlers)) {
        const running = this.active.get(type) ?? new Set<Promise<void>>();
        this.active.set(type, running);
        const limit = await spec.concurrency();
        while (!this.stopped && running.size < limit) {
          const job = await this.options.queue.claim([type]);
          if (!job) break;
          const task = this.execute(job, spec).finally(() => running.delete(task));
          running.add(task);
        }
      }
    } catch (error) {
      this.options.logger.error({ err: error }, 'job runner tick failed');
    }
  }

  async idle(): Promise<void> {
    const pending = [...this.active.values()].flatMap((set) => [...set]);
    await Promise.allSettled(pending);
  }

  private async reapStale(): Promise<void> {
    const now = Date.now();
    if (now - this.lastReap < 60_000) return;
    this.lastReap = now;
    const staleMs = this.options.staleMs ?? 5 * 60_000;
    const count = await this.options.queue.requeueStale(staleMs);
    if (count > 0) this.options.logger.warn({ count }, 'requeued stale jobs');
  }

  private async execute(job: Job, spec: JobHandlerSpec): Promise<void> {
    const logger = this.options.logger.child({ jobId: job.id, jobType: job.type });
    const heartbeat = setInterval(
      () => void this.options.queue.heartbeat(job.id).catch(() => undefined),
      this.options.heartbeatMs ?? 30_000,
    );
    try {
      await spec.handle(job);
      await this.options.queue.complete(job.id);
    } catch (error) {
      logger.error({ err: error }, 'job failed');
      await this.options.queue
        .fail(job, errorMessage(error), spec.retryDelayMs)
        .catch((failure) => {
          logger.error({ err: failure }, 'could not record job failure');
        });
    } finally {
      clearInterval(heartbeat);
    }
  }
}

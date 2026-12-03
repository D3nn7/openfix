import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase } from '../../test/db';
import type { DatabaseHandle } from '../db/client';
import { JobQueue } from './queue';
import { JobRunner } from './runner';
import { createLogger } from '../logger';

let handle: DatabaseHandle;
let now = new Date('2026-01-01T00:00:00Z');
const clock = () => now;

beforeAll(async () => {
  handle = await createTestDatabase();
});
afterAll(async () => {
  await handle.close();
});

describe('JobQueue', () => {
  it('claims jobs in order and respects dedupe keys', async () => {
    const queue = new JobQueue(handle.db, clock);
    expect(await queue.enqueue('check', { n: 1 }, { dedupeKey: 'a' })).toBe(true);
    expect(await queue.enqueue('check', { n: 2 }, { dedupeKey: 'a' })).toBe(false);
    expect(await queue.enqueue('check', { n: 3 })).toBe(true);

    const first = await queue.claim(['check']);
    expect(first?.payload).toEqual({ n: 1 });
    const second = await queue.claim(['check']);
    expect(second?.payload).toEqual({ n: 3 });
    expect(await queue.claim(['check'])).toBeNull();

    await queue.complete(first!.id);
    expect(await queue.enqueue('check', { n: 4 }, { dedupeKey: 'a' })).toBe(true);
    const third = await queue.claim(['check']);
    await queue.complete(second!.id);
    await queue.complete(third!.id);
  });

  it('retries failed jobs until attempts are exhausted', async () => {
    const queue = new JobQueue(handle.db, clock);
    await queue.enqueue('retry', {}, { maxAttempts: 2 });
    const first = await queue.claim(['retry']);
    await queue.fail(first!, 'boom', 1000);
    expect(await queue.claim(['retry'])).toBeNull();
    now = new Date(now.getTime() + 2000);
    const second = await queue.claim(['retry']);
    expect(second?.attempts).toBe(2);
    await queue.fail(second!, 'boom again', 1000);
    now = new Date(now.getTime() + 5000);
    expect(await queue.claim(['retry'])).toBeNull();
  });

  it('requeues stale running jobs', async () => {
    const queue = new JobQueue(handle.db, clock);
    await queue.enqueue('stale', {});
    await queue.claim(['stale']);
    now = new Date(now.getTime() + 10 * 60_000);
    expect(await queue.requeueStale(5 * 60_000)).toBe(1);
    expect(await queue.claim(['stale'])).not.toBeNull();
  });
});

describe('JobRunner', () => {
  it('runs handlers and records completion', async () => {
    const queue = new JobQueue(handle.db, () => new Date());
    const seen: number[] = [];
    const runner = new JobRunner({
      queue,
      logger: createLogger('silent'),
      handlers: {
        work: {
          concurrency: () => 2,
          handle: async (job) => {
            seen.push(job.payload['n'] as number);
          },
        },
      },
    });
    await queue.enqueue('work', { n: 1 });
    await queue.enqueue('work', { n: 2 });
    runner.start();
    await runner.tick();
    await runner.idle();
    await runner.stop();
    expect(seen.sort()).toEqual([1, 2]);
  });
});

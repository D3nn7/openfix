import { z } from 'zod';
import type { Container } from './container';
import { ANALYSIS_JOB, type AnalysisJobPayload } from './modules/analysis/analysis.service';
import { CHECK_JOB } from './modules/checks/scheduler';
import { HEARTBEAT_KEY } from './modules/dashboard/dashboard.service';
import { FIX_JOB, type FixJobPayload } from './modules/fixes/fix.service';
import { errorMessage } from './platform/errors';
import { JobRunner } from './platform/jobs/runner';

const checkPayload = z.object({ sourceId: z.uuid(), scope: z.enum(['health', 'security']) });
const fixPayload = z.object({ runId: z.uuid(), phase: z.enum(['run', 'publish']) });
const analysisPayload = z.object({ analysisId: z.uuid() });

const SCHEDULER_MS = 30_000;
const MAINTENANCE_MS = 60_000;
const PULL_REQUEST_MS = 5 * 60_000;
const AUTOFIX_MS = 5 * 60_000;
const ORPHAN_MS = 10 * 60_000;
// Each skill is checked at most once a day; the timer only looks for the ones that are due.
const SKILL_CHECK_MS = 30 * 60_000;
// New or changed vulnerabilities are picked up right after a check; this catches the rest.
const ANALYSIS_MS = 10 * 60_000;
const IMAGE_CHECK_MS = 30 * 60_000;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export interface Worker {
  start(): void;
  stop(): Promise<void>;
}

export function createWorker(container: Container): Worker {
  const {
    logger,
    queue,
    settings,
    checks,
    fixes,
    scheduler,
    autofix,
    auth,
    store,
    findings,
    externalSkills,
    analysis,
    images,
  } = container;

  const runner = new JobRunner({
    queue,
    logger,
    handlers: {
      [CHECK_JOB]: {
        concurrency: () => 2,
        handle: async (job) => {
          const payload = checkPayload.parse(job.payload);
          await checks.run(payload.sourceId, payload.scope);
        },
      },
      [ANALYSIS_JOB]: {
        concurrency: () => 1,
        handle: async (job) =>
          analysis.execute(analysisPayload.parse(job.payload) as AnalysisJobPayload),
      },
      [FIX_JOB]: {
        concurrency: async () => (await settings.getAutofix()).maxConcurrentRuns,
        handle: async (job) => fixes.execute(fixPayload.parse(job.payload) as FixJobPayload),
      },
    },
  });

  const timers: NodeJS.Timeout[] = [];
  const every = (ms: number, label: string, task: () => Promise<unknown>): void => {
    const run = (): void => {
      void task().catch((error: unknown) =>
        logger.error({ label, err: error, message: errorMessage(error) }, 'worker task failed'),
      );
    };
    timers.push(setInterval(run, ms));
    run();
  };

  return {
    start() {
      runner.start();
      every(SCHEDULER_MS, 'scheduler', () => scheduler.tick());
      every(MAINTENANCE_MS, 'maintenance', async () => {
        await store.setJson(HEARTBEAT_KEY, { at: container.clock().toISOString() });
        await fixes.expireSandboxes();
        await findings.unmuteExpired();
        await auth.pruneExpired();
        await queue.prune(RETENTION_MS);
      });
      every(AUTOFIX_MS, 'autofix', () => autofix.evaluate());
      every(ORPHAN_MS, 'orphans', () => fixes.reconcileOrphans());
      every(PULL_REQUEST_MS, 'pull-requests', () => fixes.syncPullRequests());
      every(SKILL_CHECK_MS, 'skills', () => externalSkills.checkDue());
      every(ANALYSIS_MS, 'analysis', async () => {
        await analysis.reconcile();
        await analysis.evaluate();
      });
      every(IMAGE_CHECK_MS, 'image-check', () => images.checkDue());
      logger.info('worker started');
    },
    async stop() {
      for (const timer of timers) clearInterval(timer);
      await runner.stop();
      logger.info('worker stopped');
    },
  };
}

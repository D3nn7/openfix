import type { ScheduleSettings } from '@openfix/shared';
import type { Clock } from '../../platform/clock';
import type { JobQueue } from '../../platform/jobs/queue';
import type { Logger } from '../../platform/logger';
import type { SettingsService } from '../settings/settings.service';
import type { CheckScope } from '../sources/source';
import type { SourceRow, SourcesService } from '../sources/sources.service';

const ERROR_RETRY_MS = 15 * 60 * 1000;
const ALL_SCOPES: CheckScope[] = ['health', 'security'];

export const CHECK_JOB = 'check';

export function checkDedupeKey(sourceId: string, scope: CheckScope): string {
  return `check:${sourceId}:${scope}`;
}

export function isDue(
  source: SourceRow,
  scope: CheckScope,
  schedule: ScheduleSettings,
  now: Date,
): boolean {
  const last = scope === 'health' ? source.lastHealthCheckAt : source.lastSecurityCheckAt;
  if (!last) return true;
  const configured =
    (scope === 'health' ? schedule.healthIntervalMinutes : schedule.securityIntervalMinutes) *
    60_000;
  const interval =
    source.lastCheckStatus === 'error' ? Math.min(configured, ERROR_RETRY_MS) : configured;
  return now.getTime() - last.getTime() >= interval;
}

export class CheckScheduler {
  constructor(
    private readonly clock: Clock,
    private readonly sources: SourcesService,
    private readonly settings: SettingsService,
    private readonly queue: JobQueue,
    private readonly logger: Logger,
  ) {}

  async tick(): Promise<number> {
    const schedule = await this.settings.getSchedule();
    const now = this.clock();
    let enqueued = 0;
    for (const source of await this.sources.listEnabledRows()) {
      for (const scope of ALL_SCOPES) {
        if (!isDue(source, scope, schedule, now)) continue;
        if (
          await this.queue.enqueue(
            CHECK_JOB,
            { sourceId: source.id, scope },
            { dedupeKey: checkDedupeKey(source.id, scope) },
          )
        ) {
          enqueued += 1;
        }
      }
    }
    if (enqueued > 0) this.logger.info({ enqueued }, 'scheduled checks');
    return enqueued;
  }

  async checkNow(sourceId: string): Promise<void> {
    await this.sources.getRow(sourceId);
    for (const scope of ALL_SCOPES) {
      await this.queue.enqueue(
        CHECK_JOB,
        { sourceId, scope },
        { dedupeKey: checkDedupeKey(sourceId, scope) },
      );
    }
  }
}

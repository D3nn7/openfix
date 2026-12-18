import { meetsSeverity, type Finding } from '@openfix/shared';
import { z } from 'zod';
import type { Clock } from '../../platform/clock';
import type { Logger } from '../../platform/logger';
import type { SettingsStore } from '../../platform/settings/settings.store';
import type { FindingsService } from '../findings/findings.service';
import { isNoFix } from '../findings/no-fix';
import {
  assessFixability,
  type RepoAccess,
  type ResourcesService,
} from '../findings/resources.service';
import type { NotificationEmitter } from '../notifications/notifications.service';
import type { SettingsService } from '../settings/settings.service';
import type { FixService } from './fix.service';
import type { RunsRepo } from './runs.repo';

const HOUR = 60 * 60 * 1000;
const ACTIVE_WINDOW_MS = 7 * 24 * HOUR;
const FAILURE_COOLDOWN_MS = 6 * HOUR;
const LIMIT_NOTICE_KEY = 'autofix.limitNoticeDay';

export class AutofixService {
  constructor(
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly settings: SettingsService,
    private readonly store: SettingsStore,
    private readonly findings: FindingsService,
    private readonly resources: ResourcesService,
    private readonly repoAccess: RepoAccess,
    private readonly runs: RunsRepo,
    private readonly fixes: FixService,
    private readonly notifications: NotificationEmitter,
  ) {}

  async evaluate(): Promise<number> {
    const config = await this.settings.getAutofix();
    if (!config.enabled) return 0;

    const now = this.clock();
    const accessible = await this.repoAccess.accessibleRepos();
    const open = await this.findings.list({ status: 'open', awaitingFix: false, limit: 500 });
    const blocked = await this.runs.blockedFindingIds(
      new Date(now.getTime() - ACTIVE_WINDOW_MS),
      new Date(now.getTime() - FAILURE_COOLDOWN_MS),
    );

    const byResource = new Map<string, Finding[]>();
    for (const finding of open) {
      if (blocked.has(finding.id) || !meetsSeverity(finding.severity, config.minSeverity)) continue;
      if (isNoFix(finding.kind, finding.details) || finding.fixability.state === 'blocked')
        continue;
      byResource.set(finding.resourceId, [...(byResource.get(finding.resourceId) ?? []), finding]);
    }

    let started = 0;
    const since = new Date(now.getTime() - 24 * HOUR);
    for (const [resourceId, group] of byResource) {
      if ((await this.runs.countActive()) >= config.maxConcurrentRuns) break;
      const resource = await this.resources.get(resourceId);
      if (!assessFixability(resource, accessible).fixable) continue;
      if (await this.runs.activeRunForResource(resourceId)) continue;
      if ((await this.runs.countAutoSince(since)) >= config.maxRunsPerDay) {
        await this.noticeLimit(config.maxRunsPerDay);
        break;
      }
      try {
        await this.fixes.start({ findingIds: group.map((finding) => finding.id) }, 'auto');
        started += 1;
      } catch (error) {
        this.logger.warn({ err: error, resourceId }, 'auto-fix could not start');
      }
    }
    return started;
  }

  private async noticeLimit(limit: number): Promise<void> {
    const day = this.clock().toISOString().slice(0, 10);
    const stored = await this.store.getJson(LIMIT_NOTICE_KEY, z.object({ day: z.string() }), {
      day: '',
    });
    if (stored.day === day) return;
    await this.store.setJson(LIMIT_NOTICE_KEY, { day });
    await this.notifications.emit({ event: 'fix.limit_reached', limit });
  }
}

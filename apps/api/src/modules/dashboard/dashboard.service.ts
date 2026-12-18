import type { ComponentStatus, Dashboard } from '@openfix/shared';
import { count, eq, gt, inArray, max, ne, sql } from 'drizzle-orm';
import type { Clock } from '../../platform/clock';
import type { Database } from '../../platform/db/client';
import { fixRuns, resources, sources } from '../../platform/db/schema';
import type { SettingsStore } from '../../platform/settings/settings.store';
import { z } from 'zod';
import type { FindingsService } from '../findings/findings.service';
import type { RunsRepo } from '../fixes/runs.repo';
import type { GithubService } from '../github/github.service';
import type { ImageCheckService } from '../images/image-check.service';
import type { NotificationService } from '../notifications/notifications.service';
import type { SandboxRuntime } from '../sandbox/sandbox.runtime';
import type { SettingsService } from '../settings/settings.service';

export const HEARTBEAT_KEY = 'worker.heartbeat';
const HEARTBEAT_STALE_MS = 3 * 60 * 1000;

export class DashboardService {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
    private readonly store: SettingsStore,
    private readonly findings: FindingsService,
    private readonly runs: RunsRepo,
    private readonly settings: SettingsService,
    private readonly github: GithubService,
    private readonly notifications: NotificationService,
    private readonly runtime: SandboxRuntime,
    private readonly images: Pick<ImageCheckService, 'summary'>,
  ) {}

  async overview(): Promise<Dashboard> {
    const [total] = await this.db
      .select({ value: count() })
      .from(resources)
      .where(ne(resources.status, 'removed'));
    const [excluded] = await this.db
      .select({ value: count() })
      .from(resources)
      .where(sql`${resources.status} <> 'removed' and ${resources.excluded} = true`);
    const [last] = await this.db.select({ value: max(sources.lastCheckAt) }).from(sources);
    const [recent] = await this.db
      .select({ value: count() })
      .from(fixRuns)
      .where(gt(fixRuns.createdAt, new Date(this.clock().getTime() - 24 * 3600 * 1000)));
    const [awaiting] = await this.db
      .select({ value: count() })
      .from(fixRuns)
      .where(inArray(fixRuns.status, ['awaiting_approval', 'waiting']));
    return {
      openBySeverity: await this.findings.openCountsBySeverity(),
      awaitingFix: await this.findings.awaitingFixCount(),
      notFixable: await this.findings.notFixableCounts(),
      hardenedImages: await this.images.summary(),
      resources: { total: total?.value ?? 0, excluded: excluded?.value ?? 0 },
      runs: {
        active: (await this.runs.countActive()) + (awaiting?.value ?? 0),
        last24h: recent?.value ?? 0,
      },
      lastCheckAt: last?.value ? new Date(last.value).toISOString() : null,
      recentFindings: await this.findings.list({ status: 'open', awaitingFix: false, limit: 8 }),
      recentRuns: await this.runs.list(5),
    };
  }

  async components(): Promise<ComponentStatus[]> {
    const result: ComponentStatus[] = [];
    result.push({ id: 'database', label: 'Database', status: 'ok', detail: 'Connected' });

    const heartbeat = await this.store.getJson(HEARTBEAT_KEY, z.object({ at: z.string() }), {
      at: '',
    });
    const age = heartbeat.at
      ? this.clock().getTime() - new Date(heartbeat.at).getTime()
      : Number.POSITIVE_INFINITY;
    result.push({
      id: 'worker',
      label: 'Worker',
      status: age < HEARTBEAT_STALE_MS ? 'ok' : 'error',
      detail: Number.isFinite(age)
        ? `Last heartbeat ${Math.round(age / 1000)}s ago`
        : 'No heartbeat yet',
    });

    const configured = await this.db.select().from(sources).where(eq(sources.enabled, true));
    const failing = configured.filter((source) => source.lastCheckStatus === 'error');
    result.push({
      id: 'sources',
      label: 'Sources',
      status: configured.length === 0 ? 'unconfigured' : failing.length > 0 ? 'warn' : 'ok',
      detail:
        configured.length === 0
          ? 'No source configured'
          : failing.length > 0
            ? `${failing.length} of ${configured.length} failing`
            : `${configured.length} active`,
    });

    const apprise = await this.notifications.health();
    result.push({
      id: 'apprise',
      label: 'Apprise',
      status: apprise.ok ? 'ok' : 'warn',
      detail: apprise.message,
    });

    const docker = await this.runtime.ping();
    result.push({
      id: 'docker',
      label: 'Sandbox runtime',
      status: docker ? 'ok' : 'warn',
      detail: docker ? 'Docker reachable' : 'Docker is not reachable',
    });

    const llm = await this.settings.getLlm();
    result.push({
      id: 'llm',
      label: 'LLM',
      status: llm.hasApiKey ? 'ok' : 'unconfigured',
      detail: llm.hasApiKey ? `${llm.provider} / ${llm.model}` : 'Not configured',
    });

    const github = await this.github.status();
    result.push({
      id: 'github',
      label: 'GitHub App',
      status: !github.configured
        ? 'unconfigured'
        : github.installations.length === 0
          ? 'warn'
          : 'ok',
      detail: !github.configured
        ? 'Not configured'
        : github.installations.length === 0
          ? 'App created, not installed yet'
          : `${github.installations.length} installation(s)`,
    });
    return result;
  }
}

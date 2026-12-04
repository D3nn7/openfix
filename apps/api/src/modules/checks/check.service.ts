import type { CheckStatus } from '@openfix/shared';
import { eq } from 'drizzle-orm';
import type { Clock } from '../../platform/clock';
import type { Database } from '../../platform/db/client';
import { checkRuns } from '../../platform/db/schema';
import { errorMessage } from '../../platform/errors';
import type { Logger } from '../../platform/logger';
import type { IngestResult } from '../findings/ingest';
import type { FindingsService } from '../findings/findings.service';
import type { FindingPolicy } from '../findings/no-fix';
import type { NotificationEmitter } from '../notifications/notifications.service';
import type { CheckScope } from '../sources/source';
import { describeCoolifyError } from '../sources/coolify/coolify.client';
import type { SourceRow, SourcesService } from '../sources/sources.service';

const FAILURE_RENOTIFY_MS = 24 * 60 * 60 * 1000;
const MAX_NOTIFIED_FINDINGS = 25;

export interface CheckContext {
  source: SourceRow;
  scope: CheckScope;
  result: IngestResult;
}

export type AfterIngestHook = (context: CheckContext) => Promise<void>;

export class CheckService {
  private readonly hooks: AfterIngestHook[] = [];

  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly sources: SourcesService,
    private readonly findings: FindingsService,
    private readonly notifications: NotificationEmitter,
    private readonly policy: FindingPolicy,
  ) {}

  onIngested(hook: AfterIngestHook): void {
    this.hooks.push(hook);
  }

  async run(sourceId: string, scope: CheckScope): Promise<CheckStatus | 'skipped'> {
    let source: SourceRow;
    try {
      source = await this.sources.getRow(sourceId);
    } catch {
      return 'skipped';
    }
    if (!source.enabled) return 'skipped';

    const [checkRun] = await this.db
      .insert(checkRuns)
      .values({ sourceId, scope, status: 'running', startedAt: this.clock() })
      .returning({ id: checkRuns.id });

    try {
      const snapshot = await this.sources.createIssueSource(source).collect(scope);
      const result = await this.findings.ingest(source.id, snapshot);
      const status: CheckStatus = snapshot.warnings.length > 0 ? 'partial' : 'ok';
      const warningText = snapshot.warnings.slice(0, 3).join('; ') || null;
      await this.finish(checkRun?.id, status, warningText, {
        created: result.created.length,
        reopened: result.reopened.length,
        fixAvailable: result.fixAvailable.length,
        resolved: result.resolved.length,
        resources: snapshot.resources.length,
        warnings: snapshot.warnings,
      });
      await this.sources.recordCheck(source.id, scope, {
        status,
        error: warningText,
        at: this.clock(),
      });
      await this.notifyChanges(source, result);
      for (const hook of this.hooks) {
        await hook({ source, scope, result }).catch((error: unknown) => {
          this.logger.error({ err: error }, 'post-check hook failed');
        });
      }
      return status;
    } catch (error) {
      const message = source.type === 'coolify' ? describeCoolifyError(error) : errorMessage(error);
      this.logger.warn({ sourceId, scope, err: error }, 'check failed');
      await this.finish(checkRun?.id, 'error', message, {});
      await this.sources.recordCheck(source.id, scope, {
        status: 'error',
        error: message,
        at: this.clock(),
      });
      await this.notifyFailure(source, message);
      return 'error';
    }
  }

  private async finish(
    id: string | undefined,
    status: CheckStatus,
    error: string | null,
    stats: Record<string, unknown>,
  ): Promise<void> {
    if (!id) return;
    await this.db
      .update(checkRuns)
      .set({ status, error, stats, finishedAt: this.clock() })
      .where(eq(checkRuns.id, id));
  }

  private async notifyChanges(source: SourceRow, result: IngestResult): Promise<void> {
    // Findings without an upstream fix are not actionable: they are announced once a fix exists.
    const separate = await this.policy.separateNoFix();
    const fresh = [
      ...[...result.created, ...result.reopened].filter((finding) => !(separate && finding.noFix)),
      ...result.fixAvailable,
    ].filter((finding) => !finding.resourceExcluded);
    if (fresh.length > 0) {
      await this.notifications.emit({
        event: 'finding.new',
        sourceName: source.name,
        total: fresh.length,
        findings: fresh.slice(0, MAX_NOTIFIED_FINDINGS),
      });
    }
    const resolved = result.resolved.filter((finding) => !finding.resourceExcluded);
    if (resolved.length > 0) {
      await this.notifications.emit({
        event: 'finding.resolved',
        sourceName: source.name,
        total: resolved.length,
        findings: resolved.slice(0, MAX_NOTIFIED_FINDINGS),
      });
    }
  }

  private async notifyFailure(source: SourceRow, message: string): Promise<void> {
    const now = this.clock();
    const last = source.lastFailureNotifiedAt;
    const alreadyFailing = source.lastCheckStatus === 'error';
    if (alreadyFailing && last && now.getTime() - last.getTime() < FAILURE_RENOTIFY_MS) return;
    await this.notifications.emit({
      event: 'check.failed',
      sourceName: source.name,
      error: message,
    });
    await this.sources.markFailureNotified(source.id, now);
  }
}

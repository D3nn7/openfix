import {
  DEFAULT_ENABLED_EVENTS,
  type CreateTargetInput,
  type DeliveryResult,
  type NotificationLogEntry,
  type NotificationTarget,
  type UpdateTargetInput,
} from '@openfix/shared';
import { desc, eq } from 'drizzle-orm';
import type { SecretBox } from '../../platform/crypto/secretbox';
import type { Database } from '../../platform/db/client';
import { notificationLog, notificationTargets } from '../../platform/db/schema';
import { badRequest, errorMessage, notFound } from '../../platform/errors';
import type { Logger } from '../../platform/logger';
import type { NotificationTransport } from './apprise.client';
import {
  formatNotification,
  previewUrl,
  TEST_NOTIFICATION,
  type NotificationPayload,
} from './formatters';

type TargetRow = typeof notificationTargets.$inferSelect;

export interface NotificationEmitter {
  emit(payload: NotificationPayload): Promise<void>;
}

export class NotificationService implements NotificationEmitter {
  constructor(
    private readonly db: Database,
    private readonly box: SecretBox,
    private readonly transport: NotificationTransport,
    private readonly appUrl: string,
    private readonly logger: Logger,
  ) {}

  async list(): Promise<NotificationTarget[]> {
    const rows = await this.db
      .select()
      .from(notificationTargets)
      .orderBy(notificationTargets.createdAt);
    return rows.map(toDto);
  }

  async create(input: CreateTargetInput): Promise<NotificationTarget> {
    const [row] = await this.db
      .insert(notificationTargets)
      .values({
        name: input.name,
        secretUrls: this.box.seal(JSON.stringify(input.urls)),
        urlPreviews: input.urls.map(previewUrl),
        events: input.events.length > 0 ? input.events : DEFAULT_ENABLED_EVENTS,
        enabled: input.enabled,
      })
      .returning();
    if (!row) throw new Error('Target insert returned no row');
    return toDto(row);
  }

  async update(id: string, input: UpdateTargetInput): Promise<NotificationTarget> {
    const existing = await this.getRow(id);
    const patch: Partial<typeof notificationTargets.$inferInsert> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.enabled !== undefined) patch.enabled = input.enabled;
    if (input.events !== undefined) patch.events = input.events;
    const urls = this.nextUrls(existing, input);
    if (urls) {
      patch.secretUrls = this.box.seal(JSON.stringify(urls));
      patch.urlPreviews = urls.map(previewUrl);
    }
    if (Object.keys(patch).length > 0) {
      await this.db.update(notificationTargets).set(patch).where(eq(notificationTargets.id, id));
    }
    return toDto(await this.getRow(id));
  }

  private nextUrls(existing: TargetRow, input: UpdateTargetInput): string[] | null {
    if (input.urls !== undefined) return input.urls;
    if (input.addUrls === undefined && input.removeUrlIndexes === undefined) return null;
    const stored = JSON.parse(this.box.open(existing.secretUrls)) as string[];
    const removed = new Set(input.removeUrlIndexes ?? []);
    if ([...removed].some((index) => index >= stored.length)) {
      throw badRequest('Unknown URL index');
    }
    const next = [...stored.filter((_, index) => !removed.has(index)), ...(input.addUrls ?? [])];
    if (next.length === 0) throw badRequest('A target needs at least one URL');
    if (next.length > 10) throw badRequest('A target can have at most 10 URLs');
    return next;
  }

  async remove(id: string): Promise<void> {
    await this.getRow(id);
    await this.db.delete(notificationTargets).where(eq(notificationTargets.id, id));
  }

  async emit(payload: NotificationPayload): Promise<void> {
    try {
      const rows = await this.db
        .select()
        .from(notificationTargets)
        .where(eq(notificationTargets.enabled, true));
      const targets = rows.filter((row) => row.events.includes(payload.event));
      const message = formatNotification(payload, this.appUrl);
      await Promise.all(
        targets.map(async (target) => {
          const result = await this.deliver(target, message);
          await this.log(target, payload.event, message.title, result);
        }),
      );
    } catch (error) {
      this.logger.error({ err: error, event: payload.event }, 'notification dispatch failed');
    }
  }

  async sendTest(id: string): Promise<DeliveryResult> {
    const target = await this.getRow(id);
    const result = await this.deliver(target, TEST_NOTIFICATION);
    await this.log(target, 'test', TEST_NOTIFICATION.title, result);
    return result;
  }

  async testUrls(urls: string[]): Promise<DeliveryResult> {
    return this.transport.send({ urls, ...TEST_NOTIFICATION });
  }

  async history(limit = 100): Promise<NotificationLogEntry[]> {
    const rows = await this.db
      .select()
      .from(notificationLog)
      .orderBy(desc(notificationLog.id))
      .limit(limit);
    return rows.map((row) => ({
      id: row.id,
      targetId: row.targetId,
      targetName: row.targetName,
      event: row.event,
      title: row.title,
      status: row.status === 'sent' ? 'sent' : 'failed',
      error: row.error,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async health(): Promise<DeliveryResult> {
    return this.transport.health();
  }

  private async deliver(
    target: TargetRow,
    message: ReturnType<typeof formatNotification>,
  ): Promise<DeliveryResult> {
    try {
      const urls = JSON.parse(this.box.open(target.secretUrls)) as string[];
      return await this.transport.send({ urls, ...message });
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }
  }

  private async log(
    target: TargetRow,
    event: string,
    title: string,
    result: DeliveryResult,
  ): Promise<void> {
    await this.db.insert(notificationLog).values({
      targetId: target.id,
      targetName: target.name,
      event,
      title,
      status: result.ok ? 'sent' : 'failed',
      error: result.ok ? null : result.message,
    });
  }

  private async getRow(id: string): Promise<TargetRow> {
    const [row] = await this.db
      .select()
      .from(notificationTargets)
      .where(eq(notificationTargets.id, id))
      .limit(1);
    if (!row) throw notFound('Notification target');
    return row;
  }
}

function toDto(row: TargetRow): NotificationTarget {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    events: row.events as NotificationTarget['events'],
    urlPreviews: row.urlPreviews,
    createdAt: row.createdAt.toISOString(),
  };
}

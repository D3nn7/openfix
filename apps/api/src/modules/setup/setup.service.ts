import { count } from 'drizzle-orm';
import type { SetupStatus } from '@openfix/shared';
import type { Database } from '../../platform/db/client';
import { notificationTargets, sources } from '../../platform/db/schema';
import type { SettingsStore } from '../../platform/settings/settings.store';
import { badRequest } from '../../platform/errors';
import type { AuthService } from '../auth/auth.service';
import type { SettingsService } from '../settings/settings.service';

export class SetupService {
  constructor(
    private readonly db: Database,
    private readonly store: SettingsStore,
    private readonly settings: SettingsService,
    private readonly auth: AuthService,
  ) {}

  async status(): Promise<SetupStatus> {
    const [sourceCount] = await this.db.select({ value: count() }).from(sources);
    const [targetCount] = await this.db.select({ value: count() }).from(notificationTargets);
    const hasAdmin = await this.auth.hasAdmin();
    return {
      hasAdmin,
      completed: await this.settings.isOnboardingCompleted(),
      steps: {
        admin: hasAdmin,
        source: (sourceCount?.value ?? 0) > 0,
        notifications: (targetCount?.value ?? 0) > 0,
        llm: await this.store.has('llm.apiKey'),
        github: await this.store.has('github.app'),
      },
    };
  }

  async complete(): Promise<void> {
    const status = await this.status();
    if (!status.steps.source)
      throw badRequest('Add at least one source before finishing the setup');
    await this.settings.completeOnboarding();
  }
}

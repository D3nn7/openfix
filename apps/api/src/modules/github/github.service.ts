import { randomBytes } from 'node:crypto';
import type { GithubManifestResponse, GithubStatus } from '@openfix/shared';
import { z } from 'zod';
import type { AppConfig } from '../../config/env';
import type { Clock } from '../../platform/clock';
import { AppError, badRequest } from '../../platform/errors';
import type { Logger } from '../../platform/logger';
import type { SettingsStore } from '../../platform/settings/settings.store';
import type { RepoAccess } from '../findings/resources.service';
import type {
  GithubApi,
  GithubAppCredentials,
  InstallationInfo,
  InstallationToken,
  PullRequestState,
} from './github.client';

const APP_KEY = 'github.app';
const STATE_KEY = 'github.manifestState';
const STATE_TTL_MS = 15 * 60 * 1000;
const REPO_CACHE_MS = 5 * 60 * 1000;

const appSchema = z.object({
  id: z.number(),
  slug: z.string(),
  name: z.string(),
  htmlUrl: z.string(),
  pem: z.string(),
  clientId: z.string(),
  clientSecret: z.string(),
  webhookSecret: z.string().nullable(),
});

const stateSchema = z.object({ value: z.string(), expiresAt: z.number() });

export interface PullRequestInput {
  title: string;
  body: string;
  head: string;
  base: string;
  draft?: boolean;
}

export interface GitCredentials {
  token: string;
  installationId: number;
}

export interface GithubPort {
  tokenForRepo(repoFullName: string): Promise<GitCredentials>;
  repoInfo(repoFullName: string): Promise<{ defaultBranch: string }>;
  openPullRequest(
    repoFullName: string,
    input: PullRequestInput,
  ): Promise<{ url: string; number: number; created: boolean }>;
  comment(repoFullName: string, prNumber: number, body: string): Promise<void>;
  pullRequestState(repoFullName: string, prNumber: number): Promise<PullRequestState>;
  cloneUrl(repoFullName: string): string;
}

interface RepoCache {
  loadedAt: number;
  byRepo: Map<string, number>;
}

export class GithubService implements RepoAccess, GithubPort {
  private repoCache: RepoCache | null = null;
  private readonly tokens = new Map<number, InstallationToken>();

  constructor(
    private readonly store: SettingsStore,
    private readonly api: GithubApi,
    private readonly config: AppConfig,
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {}

  async getApp(): Promise<GithubAppCredentials | null> {
    return this.store.getSecretJson(APP_KEY, appSchema);
  }

  async status(): Promise<GithubStatus> {
    const app = await this.getApp();
    if (!app) return { configured: false, app: null, installUrl: null, installations: [] };
    let installations: InstallationInfo[] = [];
    try {
      installations = await this.api.installations(app);
    } catch (error) {
      this.logger.warn({ err: error }, 'could not list GitHub installations');
    }
    return {
      configured: true,
      app: { id: app.id, slug: app.slug, name: app.name, htmlUrl: app.htmlUrl },
      installUrl: `${this.webUrl()}/apps/${app.slug}/installations/new`,
      installations,
    };
  }

  async createManifest(): Promise<GithubManifestResponse> {
    const state = randomBytes(24).toString('base64url');
    await this.store.setJson(STATE_KEY, {
      value: state,
      expiresAt: this.clock().getTime() + STATE_TTL_MS,
    });
    const base = this.config.appOrigin;
    const manifest = {
      name: `OpenFix ${randomBytes(3).toString('hex')}`,
      url: base,
      redirect_url: `${base}/api/github/callback`,
      setup_url: `${base}/api/github/setup`,
      setup_on_update: true,
      public: false,
      default_permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' },
      default_events: [],
    };
    return {
      postUrl: `${this.webUrl()}/settings/apps/new?state=${encodeURIComponent(state)}`,
      manifest: JSON.stringify(manifest),
      state,
    };
  }

  async completeManifest(code: string, state: string): Promise<void> {
    const stored = await this.store.getJson(STATE_KEY, stateSchema, { value: '', expiresAt: 0 });
    await this.store.delete(STATE_KEY);
    if (!stored.value || stored.value !== state || stored.expiresAt < this.clock().getTime()) {
      throw badRequest('The GitHub registration expired or was started elsewhere. Start it again.');
    }
    const converted = await this.api.convertManifest(code);
    await this.store.setSecretJson(APP_KEY, {
      id: converted.id,
      slug: converted.slug,
      name: converted.name,
      htmlUrl: converted.html_url,
      pem: converted.pem,
      clientId: converted.client_id,
      clientSecret: converted.client_secret,
      webhookSecret: converted.webhook_secret ?? null,
    });
    this.invalidate();
  }

  async disconnect(): Promise<void> {
    await this.store.delete(APP_KEY);
    this.invalidate();
  }

  invalidate(): void {
    this.repoCache = null;
    this.tokens.clear();
  }

  async accessibleRepos(): Promise<Set<string> | null> {
    const cache = await this.loadRepos();
    return cache ? new Set(cache.byRepo.keys()) : null;
  }

  async tokenForRepo(repoFullName: string): Promise<GitCredentials> {
    const app = await this.requireApp();
    const cache = await this.loadRepos();
    const installationId = cache?.byRepo.get(repoFullName.toLowerCase());
    if (!installationId) {
      throw new AppError(
        'repo_not_accessible',
        `The GitHub App is not installed on ${repoFullName}`,
        409,
      );
    }
    return { token: (await this.installationToken(app, installationId)).token, installationId };
  }

  async repoInfo(repoFullName: string): Promise<{ defaultBranch: string }> {
    const { token } = await this.tokenForRepo(repoFullName);
    const repo = await this.api.repository(token, repoFullName);
    return { defaultBranch: repo.defaultBranch };
  }

  async openPullRequest(
    repoFullName: string,
    input: PullRequestInput,
  ): Promise<{ url: string; number: number; created: boolean }> {
    const { token } = await this.tokenForRepo(repoFullName);
    const existing = await this.api.findOpenPullRequest(token, repoFullName, input.head);
    if (existing) return { ...existing, created: false };
    const created = await this.api.createPullRequest(token, repoFullName, {
      draft: false,
      ...input,
    });
    return { ...created, created: true };
  }

  async comment(repoFullName: string, prNumber: number, body: string): Promise<void> {
    const { token } = await this.tokenForRepo(repoFullName);
    await this.api.commentOnIssue(token, repoFullName, prNumber, body);
  }

  async pullRequestState(repoFullName: string, prNumber: number): Promise<PullRequestState> {
    const { token } = await this.tokenForRepo(repoFullName);
    return this.api.pullRequestState(token, repoFullName, prNumber);
  }

  cloneUrl(repoFullName: string): string {
    return `${this.webUrl()}/${repoFullName}.git`;
  }

  private webUrl(): string {
    return this.config.env.GITHUB_WEB_URL.replace(/\/+$/, '');
  }

  private async requireApp(): Promise<GithubAppCredentials> {
    const app = await this.getApp();
    if (!app) throw new AppError('github_not_configured', 'The GitHub App is not configured', 409);
    return app;
  }

  private async installationToken(
    app: GithubAppCredentials,
    installationId: number,
  ): Promise<InstallationToken> {
    const cached = this.tokens.get(installationId);
    if (cached && cached.expiresAt.getTime() - this.clock().getTime() > 120_000) return cached;
    const fresh = await this.api.createInstallationToken(app, installationId);
    this.tokens.set(installationId, fresh);
    return fresh;
  }

  private async loadRepos(): Promise<RepoCache | null> {
    const app = await this.getApp();
    if (!app) return null;
    if (this.repoCache && this.clock().getTime() - this.repoCache.loadedAt < REPO_CACHE_MS)
      return this.repoCache;
    const byRepo = new Map<string, number>();
    try {
      for (const installation of await this.api.installations(app)) {
        const { token } = await this.installationToken(app, installation.id);
        for (const name of await this.api.installationRepositories(token)) {
          byRepo.set(name.toLowerCase(), installation.id);
        }
      }
    } catch (error) {
      this.logger.warn({ err: error }, 'could not load GitHub repositories');
      return this.repoCache ?? { loadedAt: 0, byRepo };
    }
    this.repoCache = { loadedAt: this.clock().getTime(), byRepo };
    return this.repoCache;
  }
}

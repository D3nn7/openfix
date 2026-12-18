import { randomBytes } from 'node:crypto';
import type { GithubManifestInput, GithubManifestResponse, GithubStatus } from '@openfix/shared';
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
const INSTALL_STATE_KEY = 'github.installState';
const ACCESS_KEY = 'github.access';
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
/** `accounts: null` is the setting of apps connected before the allowlist: every installation counts. */
const accessSchema = z.object({ accounts: z.array(z.string()).nullable() });
const sameAccount = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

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
  /** Accounts the app is installed on but that are not allowed (lower case). */
  blocked: Set<string>;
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
    if (!app) {
      return {
        configured: false,
        app: null,
        installUrl: null,
        restricted: false,
        installations: [],
      };
    }
    const allowed = await this.allowedAccounts();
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
      restricted: allowed !== null,
      installations: installations.map((installation) => ({
        ...installation,
        allowed: isAllowed(allowed, installation.account),
      })),
    };
  }

  /** The accounts OpenFix may use; `null` means every installation (apps from before the allowlist). */
  async allowedAccounts(): Promise<string[] | null> {
    return (await this.store.getJson(ACCESS_KEY, accessSchema, { accounts: null })).accounts;
  }

  async setAllowedAccounts(accounts: string[]): Promise<GithubStatus> {
    const unique = accounts.filter(
      (account, index) => accounts.findIndex((other) => sameAccount(other, account)) === index,
    );
    await this.store.setJson(ACCESS_KEY, { accounts: unique });
    this.invalidate();
    return this.status();
  }

  async createManifest(
    input: GithubManifestInput = { public: true },
  ): Promise<GithubManifestResponse> {
    const state = await this.newState(STATE_KEY);
    const base = this.config.appOrigin;
    const manifest = {
      name: `OpenFix ${randomBytes(3).toString('hex')}`,
      url: base,
      redirect_url: `${base}/api/github/callback`,
      setup_url: `${base}/api/github/setup`,
      setup_on_update: true,
      public: input.public,
      default_permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' },
      default_events: [],
    };
    const owner = input.organization
      ? `/organizations/${encodeURIComponent(input.organization)}`
      : '';
    return {
      postUrl: `${this.webUrl()}${owner}/settings/apps/new?state=${encodeURIComponent(state)}`,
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
    // A new app may be public: nothing is used until the operator allows an account.
    await this.store.setJson(ACCESS_KEY, { accounts: [] });
    this.invalidate();
  }

  /** The link to install the app on an account. Coming back through it allows that account. */
  async createInstallLink(): Promise<string> {
    const app = await this.requireApp();
    const state = await this.newState(INSTALL_STATE_KEY);
    return `${this.webUrl()}/apps/${app.slug}/installations/new?state=${encodeURIComponent(state)}`;
  }

  /**
   * GitHub sends the browser back after an installation. Only a return that carries the state we
   * issued allows the account; an installation made elsewhere must be allowed by hand.
   * Returns the allowed account, or null when nothing was allowed.
   */
  async completeInstall(state: string | undefined, installationId: number): Promise<string | null> {
    this.invalidate();
    if (!state) return null;
    const stored = await this.store.getJson(INSTALL_STATE_KEY, stateSchema, {
      value: '',
      expiresAt: 0,
    });
    if (!stored.value || stored.value !== state || stored.expiresAt < this.clock().getTime()) {
      return null;
    }
    await this.store.delete(INSTALL_STATE_KEY);
    const app = await this.requireApp();
    let installation: InstallationInfo;
    try {
      installation = await this.api.installation(app, installationId);
    } catch (error) {
      // The browser is mid-redirect: a failed lookup must not become an error page.
      this.logger.warn({ err: error }, 'could not look up the new GitHub installation');
      return null;
    }
    const allowed = await this.allowedAccounts();
    if (allowed !== null && !isAllowed(allowed, installation.account)) {
      await this.setAllowedAccounts([...allowed, installation.account]);
    }
    return installation.account;
  }

  async disconnect(): Promise<void> {
    await this.store.delete(APP_KEY);
    await this.store.delete(ACCESS_KEY);
    await this.store.delete(INSTALL_STATE_KEY);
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

  async blockedAccounts(): Promise<Set<string>> {
    return new Set((await this.loadRepos())?.blocked ?? []);
  }

  async tokenForRepo(repoFullName: string): Promise<GitCredentials> {
    const app = await this.requireApp();
    const cache = await this.loadRepos();
    const installationId = cache?.byRepo.get(repoFullName.toLowerCase());
    if (!installationId) {
      const owner = repoFullName.split('/')[0] ?? '';
      if (cache?.blocked.has(owner.toLowerCase())) {
        throw new AppError(
          'account_not_allowed',
          `${owner} is not allowed. Allow it under Settings > GitHub`,
          409,
        );
      }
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

  /** Reads one text file of a repository without cloning it. */
  async readFile(repoFullName: string, filePath: string, ref: string): Promise<string | null> {
    const { token } = await this.tokenForRepo(repoFullName);
    return this.api.fileContent(token, repoFullName, filePath, ref);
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
    const blocked = new Set<string>();
    try {
      const allowed = await this.allowedAccounts();
      for (const installation of await this.api.installations(app)) {
        if (!isAllowed(allowed, installation.account)) {
          blocked.add(installation.account.toLowerCase());
          continue;
        }
        const { token } = await this.installationToken(app, installation.id);
        for (const name of await this.api.installationRepositories(token)) {
          byRepo.set(name.toLowerCase(), installation.id);
        }
      }
    } catch (error) {
      this.logger.warn({ err: error }, 'could not load GitHub repositories');
      return this.repoCache ?? { loadedAt: 0, byRepo, blocked };
    }
    this.repoCache = { loadedAt: this.clock().getTime(), byRepo, blocked };
    return this.repoCache;
  }

  private async newState(key: string): Promise<string> {
    const state = randomBytes(24).toString('base64url');
    await this.store.setJson(key, {
      value: state,
      expiresAt: this.clock().getTime() + STATE_TTL_MS,
    });
    return state;
  }
}

function isAllowed(allowed: string[] | null, account: string): boolean {
  return allowed === null || allowed.some((entry) => sameAccount(entry, account));
}

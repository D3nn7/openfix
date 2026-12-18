import { createSign } from 'node:crypto';
import { z } from 'zod';
import { HttpError, requestJson, type FetchFn } from '../../platform/http/request';

const appInfoSchema = z.looseObject({
  id: z.number(),
  slug: z.string(),
  name: z.string(),
  html_url: z.string(),
});

const installationSchema = z.looseObject({
  id: z.number(),
  account: z.looseObject({ login: z.string(), type: z.string().nullish() }).nullish(),
  repository_selection: z.enum(['all', 'selected']),
  html_url: z.string(),
});

const accessTokenSchema = z.looseObject({ token: z.string(), expires_at: z.string() });

const repositoriesSchema = z.looseObject({
  total_count: z.number().optional(),
  repositories: z.array(z.looseObject({ full_name: z.string() })),
});

const repoSchema = z.looseObject({ full_name: z.string(), default_branch: z.string() });
const contentSchema = z.looseObject({
  type: z.literal('file'),
  encoding: z.literal('base64'),
  content: z.string(),
});

const pullSchema = z.looseObject({ html_url: z.string(), number: z.number() });
const pullStateSchema = z.looseObject({
  state: z.string(),
  merged: z.boolean().nullish(),
  merged_at: z.string().nullish(),
});
export type PullRequestState = 'open' | 'merged' | 'closed';

const manifestConversionSchema = z.looseObject({
  id: z.number(),
  slug: z.string(),
  name: z.string(),
  html_url: z.string(),
  pem: z.string(),
  client_id: z.string(),
  client_secret: z.string(),
  webhook_secret: z.string().nullish(),
});
export type ManifestConversion = z.infer<typeof manifestConversionSchema>;

export interface GithubAppCredentials {
  id: number;
  slug: string;
  name: string;
  htmlUrl: string;
  pem: string;
  clientId: string;
  clientSecret: string;
  webhookSecret: string | null;
}

export interface InstallationInfo {
  id: number;
  account: string;
  accountType: 'user' | 'organization';
  repositorySelection: 'all' | 'selected';
  htmlUrl: string;
}

export interface InstallationToken {
  token: string;
  expiresAt: Date;
}

export function createAppJwt(app: { id: number; pem: string }, nowSeconds: number): string {
  const encode = (value: object): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iat: nowSeconds - 60,
    exp: nowSeconds + 9 * 60,
    iss: String(app.id),
  })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(app.pem).toString('base64url');
  return `${unsigned}.${signature}`;
}

function toInstallationInfo(entry: z.infer<typeof installationSchema>): InstallationInfo {
  return {
    id: entry.id,
    account: entry.account?.login ?? 'unknown',
    accountType: entry.account?.type === 'Organization' ? 'organization' : 'user',
    repositorySelection: entry.repository_selection,
    htmlUrl: entry.html_url,
  };
}

export class GithubApi {
  constructor(
    private readonly apiUrl: string,
    private readonly fetchFn: FetchFn,
    private readonly clock: () => Date,
  ) {}

  async convertManifest(code: string): Promise<ManifestConversion> {
    const response = await this.request<unknown>(
      `/app-manifests/${encodeURIComponent(code)}/conversions`,
      {
        method: 'POST',
      },
    );
    return manifestConversionSchema.parse(response);
  }

  async appInfo(app: GithubAppCredentials): Promise<z.infer<typeof appInfoSchema>> {
    return appInfoSchema.parse(await this.request('/app', { bearer: this.jwt(app) }));
  }

  async installations(app: GithubAppCredentials): Promise<InstallationInfo[]> {
    const result: InstallationInfo[] = [];
    for (let page = 1; page <= 10; page += 1) {
      const payload = await this.request<unknown>(`/app/installations?per_page=100&page=${page}`, {
        bearer: this.jwt(app),
      });
      const entries = z.array(installationSchema).parse(payload);
      result.push(...entries.map(toInstallationInfo));
      if (entries.length < 100) break;
    }
    return result;
  }

  async installation(app: GithubAppCredentials, id: number): Promise<InstallationInfo> {
    const payload = await this.request<unknown>(`/app/installations/${id}`, {
      bearer: this.jwt(app),
    });
    return toInstallationInfo(installationSchema.parse(payload));
  }

  async createInstallationToken(
    app: GithubAppCredentials,
    installationId: number,
  ): Promise<InstallationToken> {
    const payload = await this.request<unknown>(
      `/app/installations/${installationId}/access_tokens`,
      {
        method: 'POST',
        bearer: this.jwt(app),
      },
    );
    const parsed = accessTokenSchema.parse(payload);
    return { token: parsed.token, expiresAt: new Date(parsed.expires_at) };
  }

  async installationRepositories(token: string): Promise<string[]> {
    const names: string[] = [];
    for (let page = 1; page <= 20; page += 1) {
      const payload = await this.request<unknown>(
        `/installation/repositories?per_page=100&page=${page}`,
        {
          bearer: token,
        },
      );
      const parsed = repositoriesSchema.parse(payload);
      names.push(...parsed.repositories.map((repo) => repo.full_name));
      if (parsed.repositories.length < 100) break;
    }
    return names;
  }

  async repository(
    token: string,
    fullName: string,
  ): Promise<{ fullName: string; defaultBranch: string }> {
    const parsed = repoSchema.parse(await this.request(`/repos/${fullName}`, { bearer: token }));
    return { fullName: parsed.full_name, defaultBranch: parsed.default_branch };
  }

  /** Text of one file at a ref; null when the path does not exist or is not a regular file. */
  async fileContent(
    token: string,
    fullName: string,
    filePath: string,
    ref: string,
  ): Promise<string | null> {
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    try {
      const payload = await this.request<unknown>(
        `/repos/${fullName}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
        { bearer: token },
      );
      const parsed = contentSchema.safeParse(payload);
      if (!parsed.success) return null;
      return Buffer.from(parsed.data.content.replace(/\s/g, ''), 'base64').toString('utf8');
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    }
  }

  async createPullRequest(
    token: string,
    fullName: string,
    input: { title: string; body: string; head: string; base: string; draft: boolean },
  ): Promise<{ url: string; number: number }> {
    const parsed = pullSchema.parse(
      await this.request(`/repos/${fullName}/pulls`, {
        method: 'POST',
        bearer: token,
        body: input,
      }),
    );
    return { url: parsed.html_url, number: parsed.number };
  }

  async findOpenPullRequest(
    token: string,
    fullName: string,
    head: string,
  ): Promise<{ url: string; number: number } | null> {
    const owner = fullName.split('/')[0] ?? '';
    const payload = await this.request<unknown>(
      `/repos/${fullName}/pulls?state=open&head=${encodeURIComponent(`${owner}:${head}`)}`,
      { bearer: token },
    );
    const [first] = z.array(pullSchema).parse(payload);
    return first ? { url: first.html_url, number: first.number } : null;
  }

  async pullRequestState(
    token: string,
    fullName: string,
    number: number,
  ): Promise<PullRequestState> {
    const pull = pullStateSchema.parse(
      await this.request(`/repos/${fullName}/pulls/${number}`, { bearer: token }),
    );
    if (pull.merged || pull.merged_at) return 'merged';
    return pull.state === 'open' ? 'open' : 'closed';
  }

  async commentOnIssue(
    token: string,
    fullName: string,
    issueNumber: number,
    body: string,
  ): Promise<void> {
    await this.request(`/repos/${fullName}/issues/${issueNumber}/comments`, {
      method: 'POST',
      bearer: token,
      body: { body },
    });
  }

  private jwt(app: GithubAppCredentials): string {
    return createAppJwt(app, Math.floor(this.clock().getTime() / 1000));
  }

  private async request<T>(
    path: string,
    options: { method?: string; bearer?: string; body?: unknown } = {},
  ): Promise<T> {
    const response = await requestJson<T>({
      fetch: this.fetchFn,
      url: `${this.apiUrl.replace(/\/+$/, '')}${path}`,
      method: options.method ?? 'GET',
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'openfix',
        ...(options.bearer ? { authorization: `Bearer ${options.bearer}` } : {}),
      },
      ...(options.body !== undefined ? { body: options.body } : {}),
      timeoutMs: 30_000,
      retries: 2,
    });
    return response.json;
  }
}

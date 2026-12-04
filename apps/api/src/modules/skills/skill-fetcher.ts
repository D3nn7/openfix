import { z } from 'zod';
import { HttpError, requestJson, type FetchFn } from '../../platform/http/request';
import { badRequest, upstream } from '../../platform/errors';

export interface RepoHead {
  ref: string;
  commitSha: string;
  license: string | null;
}

export interface TreeEntry {
  path: string;
  type: 'blob' | 'tree' | 'commit';
  mode: string;
  sha: string;
  size: number;
}

export interface RepoTree {
  rootSha: string;
  entries: TreeEntry[];
  truncated: boolean;
}

/** Reads public repositories; defined next to its consumer, implemented on the GitHub REST API. */
export interface SkillFetcher {
  /** Newest commit of `ref` (the default branch when omitted). */
  head(repo: string, ref?: string): Promise<RepoHead>;
  tree(repo: string, commitSha: string): Promise<RepoTree>;
  /** UTF-8 text of a blob; fails for binary content. */
  blob(repo: string, sha: string): Promise<string>;
}

const repoSchema = z.looseObject({
  default_branch: z.string(),
  license: z.looseObject({ spdx_id: z.string().nullish() }).nullish(),
});
const commitsSchema = z.array(z.looseObject({ sha: z.string() }));
const treeSchema = z.looseObject({
  sha: z.string(),
  truncated: z.boolean().optional(),
  tree: z.array(
    z.looseObject({
      path: z.string(),
      mode: z.string(),
      type: z.string(),
      sha: z.string(),
      size: z.number().optional(),
    }),
  ),
});
const blobSchema = z.looseObject({ content: z.string(), encoding: z.string() });

const SHA = /^[0-9a-f]{40}$/;

export class GithubSkillFetcher implements SkillFetcher {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchFn: FetchFn,
  ) {}

  async head(repo: string, ref?: string): Promise<RepoHead> {
    const info = repoSchema.parse(await this.get(`/repos/${repoPath(repo)}`));
    const branch = ref ?? info.default_branch;
    const query = new URLSearchParams({ sha: branch, per_page: '1' });
    const commits = commitsSchema.parse(
      await this.get(`/repos/${repoPath(repo)}/commits?${query.toString()}`),
    );
    const commitSha = commits[0]?.sha;
    if (!commitSha || !SHA.test(commitSha)) throw badRequest(`No commits found on ${branch}`);
    const spdx = info.license?.spdx_id ?? null;
    return {
      ref: branch,
      commitSha,
      license: spdx && spdx !== 'NOASSERTION' ? spdx : null,
    };
  }

  async tree(repo: string, commitSha: string): Promise<RepoTree> {
    assertSha(commitSha);
    const parsed = treeSchema.parse(
      await this.get(`/repos/${repoPath(repo)}/git/trees/${commitSha}?recursive=1`),
    );
    const entries: TreeEntry[] = [];
    for (const entry of parsed.tree) {
      if (entry.type !== 'blob' && entry.type !== 'tree' && entry.type !== 'commit') continue;
      entries.push({
        path: entry.path,
        type: entry.type,
        mode: entry.mode,
        sha: entry.sha,
        size: entry.size ?? 0,
      });
    }
    return { rootSha: parsed.sha, entries, truncated: parsed.truncated ?? false };
  }

  async blob(repo: string, sha: string): Promise<string> {
    assertSha(sha);
    const parsed = blobSchema.parse(await this.get(`/repos/${repoPath(repo)}/git/blobs/${sha}`));
    if (parsed.encoding !== 'base64') throw upstream('Unexpected blob encoding from GitHub');
    const bytes = Buffer.from(parsed.content, 'base64');
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw badRequest('Skill files must be UTF-8 text');
    }
  }

  private async get(path: string): Promise<unknown> {
    try {
      const response = await requestJson({
        fetch: this.fetchFn,
        url: `${this.baseUrl.replace(/\/+$/, '')}${path}`,
        headers: {
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'openfix',
        },
        timeoutMs: 20_000,
        retries: 1,
      });
      return response.json;
    } catch (error) {
      throw translate(error);
    }
  }
}

function translate(error: unknown): Error {
  if (error instanceof HttpError) {
    if (error.status === 404) return badRequest('Repository or reference not found on GitHub');
    if (error.status === 403 || error.status === 429) {
      return upstream(
        'GitHub refused the request (rate limit for anonymous access). Try again later',
      );
    }
    return upstream(`GitHub answered with HTTP ${error.status}`);
  }
  if (error instanceof z.ZodError) return upstream('Unexpected answer from GitHub');
  return error instanceof Error ? error : upstream('GitHub is not reachable');
}

function assertSha(value: string): void {
  if (!SHA.test(value)) throw badRequest('Invalid commit hash');
}

function repoPath(repo: string): string {
  return repo
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

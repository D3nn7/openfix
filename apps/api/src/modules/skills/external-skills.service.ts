import type {
  AddSkillInput,
  ApplySkillInput,
  DiscoverSkillsInput,
  DiscoverSkillsResult,
  ExternalSkill,
  SkillCheckResult,
  SkillContent,
  SkillDiff,
  SkillsOverview,
  UpdateSkillInput,
} from '@openfix/shared';
import type { Clock } from '../../platform/clock';
import type { SkillSnapshot } from '../../platform/db/schema';
import { badRequest, conflict, errorMessage, notFound } from '../../platform/errors';
import type { Logger } from '../../platform/logger';
import type { NotificationEmitter } from '../notifications/notifications.service';
import { BUILTIN_SKILLS } from './builtin';
import type { ExternalSkillRow, ExternalSkillsRepo } from './external-skills.repo';
import { MAX_SKILL_BYTES, parseSkillMarkdown, type Skill } from './skill';
import { diffSkillFiles, type SkillFiles } from './skill-diff';
import type { RepoHead, RepoTree, SkillFetcher } from './skill-fetcher';
import { findSkillFolders, folderTreeSha, selectSkillFiles } from './skill-tree';
import type { ExternalSkillSource } from './skills.service';

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const BLOB_CONCURRENCY = 4;

type Outcome = 'unchanged' | 'update' | 'applied' | 'failed';

interface CheckCache {
  heads: Map<string, Promise<RepoHead>>;
  trees: Map<string, Promise<RepoTree>>;
}

/** What the agents and the reviewer see of a skill: every file, SKILL.md rebuilt from the parsed parts. */
export function skillFiles(skill: {
  name: string;
  description: string;
  body: string;
  files: Record<string, string>;
}): SkillFiles {
  const main = `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.body}\n`;
  return { 'SKILL.md': main, ...skill.files };
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await task(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export class ExternalSkillsService implements ExternalSkillSource {
  constructor(
    private readonly repo: ExternalSkillsRepo,
    private readonly fetcher: SkillFetcher,
    private readonly notifications: NotificationEmitter,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly webUrl: string,
  ) {}

  async overview(): Promise<SkillsOverview> {
    const rows = await this.repo.list();
    return {
      builtin: BUILTIN_SKILLS.map((skill) => ({
        name: skill.name,
        description: skill.description,
        requiresDocker: skill.requires === 'docker',
      })),
      external: rows.map((row) => this.toDto(row)),
    };
  }

  async enabledSkills(): Promise<Skill[]> {
    return (await this.repo.list())
      .filter((row) => row.enabled)
      .map((row): Skill => ({
        name: row.name,
        description: row.description,
        origin: 'external',
        body: row.body,
        files: row.files,
      }));
  }

  builtinContent(name: string): SkillContent {
    const skill = BUILTIN_SKILLS.find((entry) => entry.name === name);
    if (!skill) throw notFound('Skill');
    return {
      name: skill.name,
      description: skill.description,
      origin: 'builtin',
      body: skill.body,
      files: Object.entries(skill.files).map(([path, content]) => ({ path, content })),
    };
  }

  async content(id: string): Promise<SkillContent> {
    const row = await this.require(id);
    return {
      name: row.name,
      description: row.description,
      origin: 'external',
      body: row.body,
      files: Object.entries(row.files).map(([path, content]) => ({ path, content })),
    };
  }

  async discover(input: DiscoverSkillsInput): Promise<DiscoverSkillsResult> {
    const head = await this.fetcher.head(input.repo, input.ref);
    const tree = await this.fetcher.tree(input.repo, head.commitSha);
    const added = new Set(
      (await this.repo.list()).filter((row) => row.repo === input.repo).map((row) => row.path),
    );
    return {
      repo: input.repo,
      ref: head.ref,
      commitSha: head.commitSha,
      license: head.license,
      truncated: tree.truncated,
      skills: findSkillFolders(tree.entries).map((path) => ({
        path,
        name:
          path === '' ? (input.repo.split('/')[1] ?? input.repo) : (path.split('/').pop() ?? path),
        alreadyAdded: added.has(path),
      })),
    };
  }

  /** Fetches and pins a skill. It starts disabled: nothing reaches the agents before the operator opts in. */
  async add(input: AddSkillInput): Promise<ExternalSkill> {
    const existing = (await this.repo.list()).find(
      (row) => row.repo === input.repo && row.path === input.path,
    );
    if (existing) throw conflict(`${existing.name} is already added`);

    const head = await this.fetcher.head(input.repo, input.ref);
    const tree = await this.fetcher.tree(input.repo, head.commitSha);
    const snapshot = await this.snapshot(input.repo, tree, input.path, head);
    if (BUILTIN_SKILLS.some((skill) => skill.name === snapshot.name)) {
      throw conflict(`The name ${snapshot.name} is reserved by a built-in skill`);
    }
    if ((await this.repo.list()).some((row) => row.name === snapshot.name)) {
      throw conflict(`A skill named ${snapshot.name} already exists`);
    }
    const row = await this.repo.insert({
      name: snapshot.name,
      description: snapshot.description,
      repo: input.repo,
      path: input.path,
      ref: head.ref,
      commitSha: snapshot.commitSha,
      treeSha: snapshot.treeSha,
      license: head.license,
      body: snapshot.body,
      files: snapshot.files,
      lastCheckedAt: this.clock(),
    });
    return this.toDto(row);
  }

  async update(id: string, input: UpdateSkillInput): Promise<ExternalSkill> {
    await this.require(id);
    const row = await this.repo.update(
      id,
      {
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.autoApply !== undefined ? { autoApply: input.autoApply } : {}),
      },
      this.clock(),
    );
    if (!row) throw notFound('Skill');
    return this.toDto(row);
  }

  async remove(id: string): Promise<void> {
    if (!(await this.repo.remove(id))) throw notFound('Skill');
  }

  async diff(id: string): Promise<SkillDiff> {
    const row = await this.require(id);
    if (!row.pending) throw conflict('No update is waiting for review');
    const result = diffSkillFiles(skillFiles(row), skillFiles(row.pending));
    return { fromSha: row.commitSha, toSha: row.pending.commitSha, ...result };
  }

  /** Applies exactly the version that was reviewed; no new download happens here. */
  async apply(id: string, input: ApplySkillInput): Promise<ExternalSkill> {
    const row = await this.require(id);
    if (!row.pending) throw conflict('No update is waiting for review');
    if (row.pending.commitSha !== input.commitSha) {
      throw conflict('The update changed since you reviewed it. Review it again');
    }
    return this.toDto(await this.promote(row, row.pending));
  }

  async dismiss(id: string): Promise<ExternalSkill> {
    const row = await this.require(id);
    if (!row.pending) return this.toDto(row);
    const updated = await this.repo.update(
      id,
      { pending: null, notifiedSha: row.pending.commitSha },
      this.clock(),
    );
    if (!updated) throw notFound('Skill');
    return this.toDto(updated);
  }

  async checkOne(id: string): Promise<ExternalSkill> {
    const row = await this.require(id);
    await this.checkRow(row, this.newCache());
    return this.toDto(await this.require(id));
  }

  /** The operator asked: every skill, enabled or not. */
  async checkAll(): Promise<SkillCheckResult> {
    return this.checkRows(await this.repo.list());
  }

  /** The daily job: enabled skills that were not looked at for a day. */
  async checkDue(): Promise<SkillCheckResult> {
    const limit = this.clock().getTime() - CHECK_INTERVAL_MS;
    const due = (await this.repo.list()).filter(
      (row) => row.enabled && (!row.lastCheckedAt || row.lastCheckedAt.getTime() <= limit),
    );
    return this.checkRows(due);
  }

  private async checkRows(rows: ExternalSkillRow[]): Promise<SkillCheckResult> {
    const cache = this.newCache();
    const result: SkillCheckResult = { checked: 0, updatesAvailable: 0, applied: 0, failed: 0 };
    for (const row of rows) {
      result.checked += 1;
      const outcome = await this.checkRow(row, cache);
      if (outcome === 'update') result.updatesAvailable += 1;
      if (outcome === 'applied') result.applied += 1;
      if (outcome === 'failed') result.failed += 1;
    }
    return result;
  }

  private newCache(): CheckCache {
    return { heads: new Map(), trees: new Map() };
  }

  private async checkRow(row: ExternalSkillRow, cache: CheckCache): Promise<Outcome> {
    const now = this.clock();
    try {
      const headKey = `${row.repo}@${row.ref}`;
      let headRequest = cache.heads.get(headKey);
      if (!headRequest) {
        headRequest = this.fetcher.head(row.repo, row.ref);
        cache.heads.set(headKey, headRequest);
      }
      const head = await headRequest;

      const settled = { lastCheckedAt: now, lastError: null };
      if (head.commitSha === row.commitSha) {
        await this.repo.update(row.id, settled, now);
        return 'unchanged';
      }
      // Already seen: either waiting for review or dismissed by the operator.
      if (
        row.pending?.commitSha === head.commitSha ||
        (!row.pending && row.notifiedSha === head.commitSha)
      ) {
        await this.repo.update(row.id, settled, now);
        return 'unchanged';
      }

      const treeKey = `${row.repo}@${head.commitSha}`;
      let treeRequest = cache.trees.get(treeKey);
      if (!treeRequest) {
        treeRequest = this.fetcher.tree(row.repo, head.commitSha);
        cache.trees.set(treeKey, treeRequest);
      }
      const tree = await treeRequest;
      const treeSha = folderTreeSha(tree, row.path);
      if (!treeSha) throw badRequest('The skill folder no longer exists upstream');

      if (treeSha === row.treeSha) {
        // Other files changed in the repository, the skill itself did not: nothing to review.
        await this.repo.update(
          row.id,
          { ...settled, commitSha: head.commitSha, pending: null },
          now,
        );
        return 'unchanged';
      }

      const snapshot = await this.snapshot(row.repo, tree, row.path, head);
      if (snapshot.name !== row.name) {
        throw badRequest(
          `The skill was renamed upstream to ${snapshot.name}. Add it again to follow it`,
        );
      }
      const stored = await this.repo.update(row.id, { ...settled, pending: snapshot }, now);
      if (!stored) throw notFound('Skill');

      if (stored.enabled && stored.autoApply) {
        await this.promote(stored, snapshot);
        await this.emit({ event: 'skill.updated', skill: stored.name, repo: stored.repo });
        return 'applied';
      }
      if (stored.enabled && stored.notifiedSha !== snapshot.commitSha) {
        await this.repo.update(row.id, { notifiedSha: snapshot.commitSha }, now);
        await this.emit({ event: 'skill.update_available', skill: stored.name, repo: stored.repo });
      }
      return 'update';
    } catch (error) {
      this.logger.warn({ skill: row.name, err: error }, 'skill update check failed');
      await this.repo.update(row.id, { lastCheckedAt: now, lastError: errorMessage(error) }, now);
      return 'failed';
    }
  }

  private async promote(row: ExternalSkillRow, snapshot: SkillSnapshot): Promise<ExternalSkillRow> {
    const updated = await this.repo.update(
      row.id,
      {
        description: snapshot.description,
        commitSha: snapshot.commitSha,
        treeSha: snapshot.treeSha,
        body: snapshot.body,
        files: snapshot.files,
        pending: null,
        notifiedSha: snapshot.commitSha,
        lastError: null,
      },
      this.clock(),
    );
    if (!updated) throw notFound('Skill');
    return updated;
  }

  private async emit(payload: Parameters<NotificationEmitter['emit']>[0]): Promise<void> {
    try {
      await this.notifications.emit(payload);
    } catch (error) {
      this.logger.warn({ err: error }, 'skill notification failed');
    }
  }

  private async snapshot(
    repo: string,
    tree: RepoTree,
    folder: string,
    head: RepoHead,
  ): Promise<SkillSnapshot> {
    const treeSha = folderTreeSha(tree, folder);
    if (!treeSha) throw badRequest(`${folder || 'The repository root'} was not found`);
    const selected = selectSkillFiles(tree, folder);
    const texts = await mapLimit(selected, BLOB_CONCURRENCY, (file) =>
      this.fetcher.blob(repo, file.sha),
    );
    const total = texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0);
    if (total > MAX_SKILL_BYTES) throw badRequest('Skill folder is too large');
    const parsed = parseSkillMarkdown(texts[0] ?? '');
    const files: Record<string, string> = {};
    selected.forEach((file, index) => {
      if (index > 0) files[file.path] = texts[index] ?? '';
    });
    return {
      commitSha: head.commitSha,
      treeSha,
      name: parsed.name,
      description: parsed.description,
      body: parsed.body,
      files,
      fetchedAt: this.clock().toISOString(),
    };
  }

  private async require(id: string): Promise<ExternalSkillRow> {
    const row = await this.repo.get(id);
    if (!row) throw notFound('Skill');
    return row;
  }

  private toDto(row: ExternalSkillRow): ExternalSkill {
    const sources = [row.body, ...Object.values(row.files)];
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      repo: row.repo,
      path: row.path,
      ref: row.ref,
      commitSha: row.commitSha,
      license: row.license,
      enabled: row.enabled,
      autoApply: row.autoApply,
      fileCount: sources.length,
      sizeBytes: sources.reduce((sum, text) => sum + Buffer.byteLength(text), 0),
      update: row.pending
        ? { commitSha: row.pending.commitSha, fetchedAt: row.pending.fetchedAt }
        : null,
      lastCheckedAt: row.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
      lastError: row.lastError,
      url: `${this.webUrl.replace(/\/+$/, '')}/${row.repo}/tree/${row.commitSha}${row.path ? `/${row.path}` : ''}`,
    };
  }
}

import type { ImageCheck } from '@openfix/shared';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { Clock } from '../../platform/clock';
import type { Database } from '../../platform/db/client';
import { resources } from '../../platform/db/schema';
import { errorMessage, notFound } from '../../platform/errors';
import type { Logger } from '../../platform/logger';
import type { RepoAccess } from '../findings/resources.service';
import {
  IMAGE_CHECK_KEY,
  buildInfoOf,
  dockerfileCandidates,
  evaluateDockerfile,
  evaluateWithoutDockerfile,
  readImageCheck,
  unknownEvaluation,
  type ImageEvaluation,
} from './image-check';

/** Reads single files of a repository without cloning it. */
export interface RepoFiles {
  readFile(repoFullName: string, filePath: string, ref: string): Promise<string | null>;
  repoInfo(repoFullName: string): Promise<{ defaultBranch: string }>;
}

export interface HardenedPolicy {
  /** The registry hardened images come from, or null while the feature is off. */
  hardenedRegistry(): Promise<string | null>;
}

export interface HardenedSummary {
  registry: string;
  applications: number;
  hardened: number;
  partial: number;
  standard: number;
  unknown: number;
  pending: number;
}

const RECHECK_MS = 24 * 60 * 60 * 1000;
const MAX_PER_TICK = 20;

type ResourceRow = typeof resources.$inferSelect;

export class ImageCheckService {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly policy: HardenedPolicy,
    private readonly files: RepoFiles,
    private readonly access: Pick<RepoAccess, 'accessibleRepos'>,
  ) {}

  /** Checks one application now. Returns null while hardened images are off. */
  async checkNow(resourceId: string): Promise<ImageCheck | null> {
    const registry = await this.policy.hardenedRegistry();
    if (!registry) return null;
    const [row] = await this.db.select().from(resources).where(eq(resources.id, resourceId));
    if (!row) throw notFound('Application');
    return this.check(row, registry);
  }

  /** Checks the applications that were never checked, changed registry or are a day old. */
  async checkDue(): Promise<number> {
    const registry = await this.policy.hardenedRegistry();
    if (!registry) return 0;
    const rows = await this.db
      .select()
      .from(resources)
      .where(
        and(
          eq(resources.kind, 'application'),
          ne(resources.status, 'removed'),
          eq(resources.excluded, false),
        ),
      );
    const now = this.clock().getTime();
    const due = rows
      .filter((row) => {
        const stored = readImageCheck(row.metadata, registry);
        return !stored || now - new Date(stored.checkedAt).getTime() >= RECHECK_MS;
      })
      .slice(0, MAX_PER_TICK);
    let checked = 0;
    for (const row of due) {
      try {
        await this.check(row, registry);
        checked += 1;
      } catch (error) {
        this.logger.warn(
          { resourceId: row.id, message: errorMessage(error) },
          'image check failed, retrying later',
        );
      }
    }
    return checked;
  }

  async summary(): Promise<HardenedSummary | null> {
    const registry = await this.policy.hardenedRegistry();
    if (!registry) return null;
    const rows = await this.db
      .select({ metadata: resources.metadata })
      .from(resources)
      .where(
        and(
          eq(resources.kind, 'application'),
          ne(resources.status, 'removed'),
          eq(resources.excluded, false),
        ),
      );
    const summary: HardenedSummary = {
      registry,
      applications: rows.length,
      hardened: 0,
      partial: 0,
      standard: 0,
      unknown: 0,
      pending: 0,
    };
    for (const row of rows) {
      const check = readImageCheck(row.metadata, registry);
      if (check) summary[check.status] += 1;
      else summary.pending += 1;
    }
    return summary;
  }

  private async check(row: ResourceRow, registry: string): Promise<ImageCheck> {
    const evaluation = await this.evaluate(row, registry);
    const check: ImageCheck = { ...evaluation, checkedAt: this.clock().toISOString() };
    // Atomic merge: the source check writes the same column and must not lose this key.
    await this.db
      .update(resources)
      .set({
        metadata: sql`jsonb_set(${resources.metadata}, ${`{${IMAGE_CHECK_KEY}}`}::text[], ${JSON.stringify(check)}::jsonb, true)`,
      })
      .where(eq(resources.id, row.id));
    return check;
  }

  private async evaluate(row: ResourceRow, registry: string): Promise<ImageEvaluation> {
    const info = buildInfoOf(row.metadata);
    const withoutDockerfile = evaluateWithoutDockerfile(info, registry);
    if (withoutDockerfile) return withoutDockerfile;

    if (!row.repoFullName)
      return unknownEvaluation(registry, 'No GitHub repository is linked to this application');
    const accessible = await this.access.accessibleRepos();
    if (!accessible?.has(row.repoFullName.toLowerCase()))
      return unknownEvaluation(registry, 'The GitHub App has no access to the repository');

    const ref = row.gitBranch ?? (await this.files.repoInfo(row.repoFullName)).defaultBranch;
    const candidates = dockerfileCandidates(info);
    for (const candidate of candidates) {
      const text = await this.files.readFile(row.repoFullName, candidate, ref);
      if (text !== null) return evaluateDockerfile(text, registry, candidate);
    }
    return unknownEvaluation(registry, `No Dockerfile found at ${candidates.join(' or ')}`);
  }
}

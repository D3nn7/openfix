import { eq, inArray } from 'drizzle-orm';
import type { Clock } from '../../platform/clock';
import type { Database } from '../../platform/db/client';
import { findingAssessments } from '../../platform/db/schema';

export interface AssessmentInput {
  findingId: string;
  resourceId: string;
  verdict: 'fixable' | 'blocked';
  reason: string;
  plan?: string | null | undefined;
  source: 'analysis' | 'run';
  analysisId?: string | null | undefined;
}

export class AssessmentsRepo {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async upsertMany(items: AssessmentInput[]): Promise<void> {
    for (const item of items) {
      const values = {
        findingId: item.findingId,
        resourceId: item.resourceId,
        verdict: item.verdict,
        reason: item.reason,
        plan: item.plan ?? null,
        source: item.source,
        analysisId: item.analysisId ?? null,
        updatedAt: this.clock(),
      };
      await this.db
        .insert(findingAssessments)
        .values(values)
        .onConflictDoUpdate({ target: findingAssessments.findingId, set: values });
    }
  }

  async forFindings(findingIds: string[]): Promise<Array<typeof findingAssessments.$inferSelect>> {
    if (findingIds.length === 0) return [];
    return this.db
      .select()
      .from(findingAssessments)
      .where(inArray(findingAssessments.findingId, findingIds));
  }

  async forAnalysis(analysisId: string): Promise<Array<typeof findingAssessments.$inferSelect>> {
    return this.db
      .select()
      .from(findingAssessments)
      .where(eq(findingAssessments.analysisId, analysisId));
  }

  /** Forgets the verdicts so the findings are looked at again. Returns how many were removed. */
  async reset(findingIds: string[]): Promise<number> {
    if (findingIds.length === 0) return 0;
    const removed = await this.db
      .delete(findingAssessments)
      .where(inArray(findingAssessments.findingId, findingIds))
      .returning({ id: findingAssessments.findingId });
    return removed.length;
  }

  async resetResource(resourceId: string): Promise<void> {
    await this.db.delete(findingAssessments).where(eq(findingAssessments.resourceId, resourceId));
  }
}

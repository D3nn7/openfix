import type { FindingKind, Severity } from '@openfix/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { Clock } from '../../platform/clock';
import type { Database } from '../../platform/db/client';
import { sameJson } from '../../platform/json';
import { findingAssessments, findings, resources } from '../../platform/db/schema';
import type { RawFinding, SourceSnapshot } from '../sources/source';
import { isNoFix } from './no-fix';

export interface IngestedFinding {
  id: string;
  title: string;
  severity: Severity;
  kind: FindingKind;
  resourceId: string;
  resourceName: string;
  resourceExcluded: boolean;
  /** The source reports no upstream fix yet. */
  noFix: boolean;
}

export interface IngestResult {
  created: IngestedFinding[];
  reopened: IngestedFinding[];
  /** Open findings that had no upstream fix before and have one now. */
  fixAvailable: IngestedFinding[];
  resolved: IngestedFinding[];
  resourcesRemoved: number;
}

type ResourceRow = typeof resources.$inferSelect;
type FindingRow = typeof findings.$inferSelect;

const CHUNK = 500;

function chunk<T>(items: T[], size = CHUNK): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size)
    chunks.push(items.slice(index, index + size));
  return chunks;
}

function fingerprintOf(raw: RawFinding): string {
  return raw.fingerprint;
}

function hasChanged(row: FindingRow, raw: RawFinding): boolean {
  return (
    row.severity !== raw.severity ||
    row.title !== raw.title ||
    row.summary !== raw.summary ||
    !sameJson(row.details, raw.details)
  );
}

/**
 * Facts a fixability verdict was made on. Scores that drift on their own (EPSS, CVSS, known
 * exploited) are left out on purpose: a verdict that is dropped by every refresh sends the whole
 * application through the pre-analysis again, over and over.
 */
const VERDICT_FACTS = [
  'package',
  'packageType',
  'installedVersion',
  'fixedIn',
  'fixAvailable',
  'image',
] as const;

function verdictOutdated(row: FindingRow, raw: RawFinding): boolean {
  return (
    row.severity !== raw.severity ||
    VERDICT_FACTS.some((key) => !sameJson(row.details[key], raw.details[key]))
  );
}

export async function ingestSnapshot(
  db: Database,
  clock: Clock,
  sourceId: string,
  snapshot: SourceSnapshot,
): Promise<IngestResult> {
  const now = clock();
  return db.transaction(async (tx) => {
    const existingResources = await tx
      .select()
      .from(resources)
      .where(eq(resources.sourceId, sourceId));
    const byExternal = new Map<string, ResourceRow>(
      existingResources.map((row) => [row.externalId, row]),
    );
    const current = new Map<string, ResourceRow>();

    for (const discovered of snapshot.resources) {
      const row = byExternal.get(discovered.externalId);
      if (row) {
        const [updated] = await tx
          .update(resources)
          .set({
            name: discovered.name,
            kind: discovered.kind,
            status: discovered.status ?? (row.status === 'removed' ? 'unknown' : row.status),
            repoFullName:
              discovered.repoFullName !== undefined ? discovered.repoFullName : row.repoFullName,
            gitBranch: discovered.gitBranch !== undefined ? discovered.gitBranch : row.gitBranch,
            metadata: { ...row.metadata, ...discovered.metadata },
            lastSeenAt: now,
          })
          .where(eq(resources.id, row.id))
          .returning();
        if (updated) current.set(discovered.externalId, updated);
      } else {
        const [inserted] = await tx
          .insert(resources)
          .values({
            sourceId,
            externalId: discovered.externalId,
            kind: discovered.kind,
            name: discovered.name,
            status: discovered.status ?? 'unknown',
            repoFullName: discovered.repoFullName ?? null,
            gitBranch: discovered.gitBranch ?? null,
            metadata: discovered.metadata ?? {},
            firstSeenAt: now,
            lastSeenAt: now,
          })
          .returning();
        if (inserted) current.set(discovered.externalId, inserted);
      }
    }

    const removedIds: string[] = [];
    if (snapshot.resourcesComplete) {
      for (const row of existingResources) {
        if (!current.has(row.externalId) && row.status !== 'removed') removedIds.push(row.id);
      }
      for (const ids of chunk(removedIds)) {
        await tx.update(resources).set({ status: 'removed' }).where(inArray(resources.id, ids));
      }
    }

    const resourceById = new Map<string, ResourceRow>();
    for (const row of [...existingResources, ...current.values()]) resourceById.set(row.id, row);
    const toBrief = (row: FindingRow): IngestedFinding => {
      const resource = resourceById.get(row.resourceId);
      return {
        id: row.id,
        title: row.title,
        severity: row.severity as Severity,
        kind: row.kind as FindingKind,
        resourceId: row.resourceId,
        resourceName: resource?.name ?? 'unknown',
        resourceExcluded: resource?.excluded ?? false,
        noFix: isNoFix(row.kind, row.details),
      };
    };

    const existingFindings = await tx
      .select()
      .from(findings)
      .where(eq(findings.sourceId, sourceId));
    const byFingerprint = new Map<string, FindingRow>(
      existingFindings.map((row) => [row.fingerprint, row]),
    );
    const seen = new Set<string>();
    const created: IngestedFinding[] = [];
    const reopened: IngestedFinding[] = [];
    const fixAvailable: IngestedFinding[] = [];
    const touchedIds: string[] = [];
    const toInsert: Array<typeof findings.$inferInsert> = [];

    for (const raw of snapshot.findings) {
      const fingerprint = fingerprintOf(raw);
      if (seen.has(fingerprint)) continue;
      seen.add(fingerprint);
      const resource = current.get(raw.resourceExternalId);
      if (!resource) continue;
      const row = byFingerprint.get(fingerprint);
      if (!row) {
        toInsert.push({
          sourceId,
          resourceId: resource.id,
          kind: raw.kind,
          fingerprint,
          severity: raw.severity,
          status: 'open',
          title: raw.title,
          summary: raw.summary,
          details: raw.details,
          firstSeenAt: now,
          lastSeenAt: now,
        });
        continue;
      }
      if (row.status === 'resolved') {
        await tx.delete(findingAssessments).where(eq(findingAssessments.findingId, row.id));
        const [updated] = await tx
          .update(findings)
          .set({
            status: 'open',
            resolvedAt: null,
            mutedUntil: null,
            notifiedAt: null,
            severity: raw.severity,
            title: raw.title,
            summary: raw.summary,
            details: raw.details,
            lastSeenAt: now,
          })
          .where(eq(findings.id, row.id))
          .returning();
        if (updated) reopened.push(toBrief(updated));
      } else if (hasChanged(row, raw)) {
        // A verdict is only true for the facts it was made on (version, fixed version, severity).
        if (verdictOutdated(row, raw)) {
          await tx.delete(findingAssessments).where(eq(findingAssessments.findingId, row.id));
        }
        const [updated] = await tx
          .update(findings)
          .set({
            severity: raw.severity,
            title: raw.title,
            summary: raw.summary,
            details: raw.details,
            lastSeenAt: now,
          })
          .where(eq(findings.id, row.id))
          .returning();
        if (
          updated &&
          row.status === 'open' &&
          isNoFix(row.kind, row.details) &&
          !isNoFix(updated.kind, updated.details)
        ) {
          fixAvailable.push(toBrief(updated));
        }
      } else {
        touchedIds.push(row.id);
      }
    }

    for (const ids of chunk(touchedIds)) {
      await tx.update(findings).set({ lastSeenAt: now }).where(inArray(findings.id, ids));
    }
    for (const rows of chunk(toInsert)) {
      const inserted = await tx.insert(findings).values(rows).returning();
      for (const row of inserted) created.push(toBrief(row));
    }

    const covered = new Map<FindingKind, Set<string>>();
    for (const [kind, ids] of Object.entries(snapshot.coverage) as Array<[FindingKind, string[]]>) {
      covered.set(kind, new Set(ids));
    }
    const removedSet = new Set(removedIds);
    const externalOf = new Map<string, string>();
    for (const row of resourceById.values()) externalOf.set(row.id, row.externalId);

    const toResolve = existingFindings.filter((row) => {
      if (row.status === 'resolved' || seen.has(row.fingerprint)) return false;
      if (removedSet.has(row.resourceId)) return true;
      const externalId = externalOf.get(row.resourceId);
      return (
        externalId !== undefined && (covered.get(row.kind as FindingKind)?.has(externalId) ?? false)
      );
    });
    const resolved: IngestedFinding[] = [];
    for (const rows of chunk(toResolve)) {
      await tx
        .update(findings)
        .set({ status: 'resolved', resolvedAt: now })
        .where(
          and(
            inArray(
              findings.id,
              rows.map((row) => row.id),
            ),
          ),
        );
      resolved.push(...rows.map(toBrief));
    }

    return { created, reopened, fixAvailable, resolved, resourcesRemoved: removedIds.length };
  });
}

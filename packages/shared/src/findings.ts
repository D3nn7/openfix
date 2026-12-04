import { z } from 'zod';
import { isoDateSchema } from './common';
import { severitySchema } from './severity';

export const RESOURCE_KINDS = ['application', 'service', 'database'] as const;
export const resourceKindSchema = z.enum(RESOURCE_KINDS);
export type ResourceKind = z.infer<typeof resourceKindSchema>;

export const FINDING_KINDS = ['deployment_failed', 'resource_unhealthy', 'vulnerability'] as const;
export const findingKindSchema = z.enum(FINDING_KINDS);
export type FindingKind = z.infer<typeof findingKindSchema>;

export const FINDING_STATUSES = ['open', 'muted', 'ignored', 'resolved'] as const;
export const findingStatusSchema = z.enum(FINDING_STATUSES);
export type FindingStatus = z.infer<typeof findingStatusSchema>;

export const resourceSchema = z.object({
  id: z.string(),
  sourceId: z.string(),
  sourceName: z.string(),
  externalId: z.string(),
  kind: resourceKindSchema,
  name: z.string(),
  status: z.string(),
  repoFullName: z.string().nullable(),
  gitBranch: z.string().nullable(),
  fixable: z.boolean(),
  fixableReason: z.string().nullable(),
  excluded: z.boolean(),
  excludeReason: z.string().nullable(),
  openFindings: z.number().int(),
  /** Vulnerabilities without an upstream fix that are not part of `openFindings`. */
  awaitingFix: z.number().int(),
  lastSeenAt: isoDateSchema,
});
export type Resource = z.infer<typeof resourceSchema>;

export const updateResourceSchema = z
  .object({
    excluded: z.boolean(),
    excludeReason: z.string().trim().max(300).nullable(),
  })
  .partial();

export const findingSchema = z.object({
  id: z.string(),
  sourceId: z.string(),
  sourceName: z.string(),
  resourceId: z.string(),
  resourceName: z.string(),
  kind: findingKindSchema,
  severity: severitySchema,
  status: findingStatusSchema,
  title: z.string(),
  summary: z.string(),
  details: z.record(z.string(), z.unknown()),
  firstSeenAt: isoDateSchema,
  lastSeenAt: isoDateSchema,
  resolvedAt: isoDateSchema.nullable(),
  /** Set while the finding is muted: it returns to "open" at this time. */
  mutedUntil: isoDateSchema.nullable(),
  /**
   * The finding has no upstream fix yet and the "separate findings without a fix" setting is on.
   * Such findings are listed apart and not counted as needed.
   */
  awaitingFix: z.boolean(),
  activeRunId: z.string().nullable(),
});
export type Finding = z.infer<typeof findingSchema>;

export const findingQuerySchema = z.object({
  status: findingStatusSchema.optional(),
  severity: severitySchema.optional(),
  resourceId: z.string().optional(),
  kind: findingKindSchema.optional(),
  /** `true`: only findings waiting for an upstream fix, `false`: only the others. */
  awaitingFix: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type FindingQuery = z.infer<typeof findingQuerySchema>;

export const MAX_BULK_FINDINGS = 500;
export const MAX_MUTE_DAYS = 365;
/** Presets offered in the UI; the API accepts any whole number of days up to the maximum. */
export const MUTE_DAY_PRESETS = [1, 7, 30, 90] as const;

const bulkIdsSchema = z.array(z.uuid()).min(1).max(MAX_BULK_FINDINGS);

export const bulkFindingActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ignore'), ids: bulkIdsSchema }),
  z.object({ action: z.literal('reopen'), ids: bulkIdsSchema }),
  z.object({
    action: z.literal('mute'),
    ids: bulkIdsSchema,
    days: z.number().int().min(1).max(MAX_MUTE_DAYS),
  }),
]);
export type BulkFindingAction = z.infer<typeof bulkFindingActionSchema>;

export const bulkFindingResultSchema = z.object({
  /** Findings that changed. */
  updated: z.number().int(),
  /** Findings that were left alone (unknown, resolved or already in the target state). */
  skipped: z.number().int(),
});
export type BulkFindingResult = z.infer<typeof bulkFindingResultSchema>;

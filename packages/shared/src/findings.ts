import { z } from 'zod';
import { isoDateSchema } from './common';
import { severitySchema } from './severity';

export const RESOURCE_KINDS = ['application', 'service', 'database'] as const;
export const resourceKindSchema = z.enum(RESOURCE_KINDS);
export type ResourceKind = z.infer<typeof resourceKindSchema>;

export const FINDING_KINDS = ['deployment_failed', 'resource_unhealthy', 'vulnerability'] as const;
export const findingKindSchema = z.enum(FINDING_KINDS);
export type FindingKind = z.infer<typeof findingKindSchema>;

export const FINDING_STATUSES = ['open', 'resolved', 'ignored'] as const;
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
  activeRunId: z.string().nullable(),
});
export type Finding = z.infer<typeof findingSchema>;

export const findingQuerySchema = z.object({
  status: findingStatusSchema.optional(),
  severity: severitySchema.optional(),
  resourceId: z.string().optional(),
  kind: findingKindSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type FindingQuery = z.infer<typeof findingQuerySchema>;

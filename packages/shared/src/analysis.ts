import { z } from 'zod';
import { isoDateSchema } from './common';

export const ANALYSIS_STATUSES = ['queued', 'running', 'completed', 'failed'] as const;
export const analysisStatusSchema = z.enum(ANALYSIS_STATUSES);
export type AnalysisStatus = z.infer<typeof analysisStatusSchema>;

export const analysisTriggerSchema = z.enum(['update', 'manual']);

/** The latest pre-analysis of an application: can its open vulnerabilities be fixed at all? */
export const analysisSchema = z.object({
  id: z.string(),
  resourceId: z.string(),
  status: analysisStatusSchema,
  trigger: analysisTriggerSchema,
  /** Plain-language summary written by the analysis; null until it completed. */
  summary: z.string().nullable(),
  error: z.string().nullable(),
  /** Vulnerabilities that were looked at. */
  findingCount: z.number().int(),
  fixable: z.number().int(),
  blocked: z.number().int(),
  createdAt: isoDateSchema,
  finishedAt: isoDateSchema.nullable(),
});
export type Analysis = z.infer<typeof analysisSchema>;

export const MAX_VERDICTS = 100;
export const VERDICT_REASON_MAX = 500;

/** One finding of the pre-analysis. `finding` is its number in the task description. */
export const analysisVerdictSchema = z.object({
  finding: z.number().int().min(1),
  verdict: z.enum(['fixable', 'blocked']),
  reason: z.string().trim().min(1).max(VERDICT_REASON_MAX),
  plan: z.string().trim().max(VERDICT_REASON_MAX).optional(),
});
export type AnalysisVerdict = z.infer<typeof analysisVerdictSchema>;

/** A finding a fix run decided not to fix, with the reason. `finding` is its number in the task. */
export const unfixedFindingSchema = z.object({
  finding: z.number().int().min(1),
  reason: z.string().trim().min(1).max(VERDICT_REASON_MAX),
});
export type UnfixedFinding = z.infer<typeof unfixedFindingSchema>;

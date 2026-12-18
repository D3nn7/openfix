import { z } from 'zod';
import { analysisSchema } from './analysis';
import { isoDateSchema } from './common';
import { findingSchema } from './findings';
import { readinessItemSchema, runEventRecordSchema, runEventSchema, runSchema } from './runs';
import { llmProviderSchema } from './settings';

/** What an agent was given when it ran. Captured only while developer mode is on. */
export const devTraceSchema = z.object({
  capturedAt: isoDateSchema,
  model: z.object({
    provider: llmProviderSchema,
    model: z.string(),
    maxTokens: z.number(),
    temperature: z.number(),
  }),
  /** The full system prompts, keyed by agent (`coordinator`, `worker`, `analysis`). */
  prompts: z.record(z.string(), z.string()),
  limits: z.object({
    maxSteps: z.number(),
    commandTimeoutSeconds: z.number(),
    dockerTesting: z.boolean(),
  }),
  /** Skills the agents could load (their text is part of the OpenFix version, not copied here). */
  skills: z.array(z.object({ name: z.string(), origin: z.enum(['builtin', 'external']) })),
});
export type DevTrace = z.infer<typeof devTraceSchema>;

/** The transcript of one pre-analysis, stored next to it while developer mode is on. */
export const analysisTraceSchema = z.object({
  trace: devTraceSchema,
  events: z.array(runEventSchema),
  /** The transcript was cut because it got too long. */
  truncated: z.boolean(),
});
export type AnalysisTrace = z.infer<typeof analysisTraceSchema>;

export const diagnosticFlagSchema = z.object({
  code: z.string(),
  severity: z.enum(['info', 'warn']),
  message: z.string(),
});
export type DiagnosticFlag = z.infer<typeof diagnosticFlagSchema>;

const countsSchema = z.record(z.string(), z.number().int());

/** Numbers computed from the events of a run or an analysis; where to look first. */
export const diagnosticsSchema = z.object({
  durationSeconds: z.number().nullable(),
  /** Agent turns (assistant messages) per agent. */
  steps: countsSchema,
  toolCalls: z.object({
    total: z.number().int(),
    byName: countsSchema,
    errors: z.number().int(),
    errorsByName: countsSchema,
  }),
  tokens: z.object({ input: z.number().int(), output: z.number().int() }),
  delegations: z.number().int(),
  operatorMessages: z.number().int(),
  flags: z.array(diagnosticFlagSchema),
});
export type Diagnostics = z.infer<typeof diagnosticsSchema>;

export const EXPORT_VERSION = 1;

const exportHeader = {
  version: z.literal(EXPORT_VERSION),
  generatedAt: isoDateSchema,
  openfixVersion: z.string(),
  /** Credentials and token-like strings are replaced before anything leaves the server. */
  redacted: z.literal(true),
};

const exportFindingSchema = findingSchema.pick({
  id: true,
  kind: true,
  severity: true,
  status: true,
  title: true,
  summary: true,
  details: true,
  fixability: true,
});

const verdictSchema = z.object({
  findingId: z.string(),
  verdict: z.enum(['fixable', 'blocked']),
  reason: z.string(),
  plan: z.string().nullable(),
  source: z.enum(['analysis', 'run']),
});

export const runExportSchema = z.object({
  kind: z.literal('openfix.run'),
  ...exportHeader,
  run: runSchema,
  resource: z.object({
    name: z.string(),
    kind: z.string(),
    repoFullName: z.string().nullable(),
  }),
  findings: z.array(exportFindingSchema),
  /** Present when developer mode was on while the run started; null for older runs. */
  traces: z.array(devTraceSchema).nullable(),
  events: z.array(runEventRecordSchema),
  readiness: z.array(readinessItemSchema),
  /** What the pre-analysis said before the run, and what is known about the findings now. */
  analysis: analysisSchema.nullable(),
  verdicts: z.array(verdictSchema),
  diagnostics: diagnosticsSchema,
});
export type RunExport = z.infer<typeof runExportSchema>;

export const analysisExportSchema = z.object({
  kind: z.literal('openfix.analysis'),
  ...exportHeader,
  analysis: analysisSchema,
  resource: z.object({ name: z.string(), repoFullName: z.string().nullable() }),
  verdicts: z.array(verdictSchema),
  /** Null when developer mode was off while the analysis ran. */
  trace: analysisTraceSchema.nullable(),
  diagnostics: diagnosticsSchema,
});
export type AnalysisExport = z.infer<typeof analysisExportSchema>;

export const exportSummarySchema = z.object({
  runs: z.object({
    total: z.number().int(),
    byStatus: countsSchema,
    avgSteps: z.number().nullable(),
    avgDurationSeconds: z.number().nullable(),
    avgTokens: z.number().nullable(),
    toolErrorRate: z.number().nullable(),
    flags: countsSchema,
  }),
  analyses: z.object({
    total: z.number().int(),
    byStatus: countsSchema,
    fixable: z.number().int(),
    blocked: z.number().int(),
    flags: countsSchema,
  }),
});
export type ExportSummary = z.infer<typeof exportSummarySchema>;

export const developerExportQuerySchema = z.object({
  /** Only runs and analyses of the last N days. */
  days: z.coerce.number().int().min(1).max(365).default(30),
  /** Newest first, at most this many of each. */
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** Include the events and traces; without them only the diagnostics are exported. */
  events: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
});
export type DeveloperExportQuery = z.infer<typeof developerExportQuerySchema>;

export const developerExportSchema = z.object({
  kind: z.literal('openfix.export'),
  ...exportHeader,
  range: z.object({ days: z.number().int(), limit: z.number().int(), events: z.boolean() }),
  summary: exportSummarySchema,
  runs: z.array(runExportSchema),
  analyses: z.array(analysisExportSchema),
});
export type DeveloperExport = z.infer<typeof developerExportSchema>;

export const exportFormatSchema = z.object({
  format: z.enum(['json', 'md']).default('json'),
});

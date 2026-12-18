import { z } from 'zod';
import { isoDateSchema } from './common';

export const RUN_STATUSES = [
  'queued',
  'provisioning',
  'running',
  'finalizing',
  'awaiting_approval',
  'waiting',
  // `completed` means the pull request is open. A sync moves it on once GitHub reports the outcome.
  'completed',
  'merged',
  'closed',
  'failed',
  'cancelled',
] as const;
export const runStatusSchema = z.enum(RUN_STATUSES);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const ACTIVE_RUN_STATUSES: readonly RunStatus[] = [
  'queued',
  'provisioning',
  'running',
  'finalizing',
];

export function isRunActive(status: RunStatus): boolean {
  return ACTIVE_RUN_STATUSES.includes(status);
}

/** A run has two agents: the coordinator talks to the operator, the worker only executes. */
export const AGENTS = ['coordinator', 'worker'] as const;
export const agentSchema = z.enum(AGENTS);
export type AgentName = z.infer<typeof agentSchema>;

export const runTriggerSchema = z.enum(['manual', 'auto']);

export const sandboxStateSchema = z.enum(['none', 'active', 'destroyed']);
export type SandboxState = z.infer<typeof sandboxStateSchema>;

export const runSchema = z.object({
  id: z.string(),
  status: runStatusSchema,
  trigger: runTriggerSchema,
  resourceId: z.string(),
  resourceName: z.string(),
  repoFullName: z.string(),
  baseBranch: z.string(),
  workBranch: z.string(),
  prUrl: z.string().nullable(),
  prNumber: z.number().int().nullable(),
  summary: z.string().nullable(),
  error: z.string().nullable(),
  sandbox: z.object({
    state: sandboxStateSchema,
    name: z.string().nullable(),
    expiresAt: isoDateSchema.nullable(),
  }),
  findingIds: z.array(z.string()),
  usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
  createdAt: isoDateSchema,
  startedAt: isoDateSchema.nullable(),
  finishedAt: isoDateSchema.nullable(),
});
export type Run = z.infer<typeof runSchema>;

export const MAX_FINDINGS_PER_RUN = 100;

export const createRunSchema = z.object({
  findingIds: z.array(z.string()).min(1).max(MAX_FINDINGS_PER_RUN),
  instructions: z.string().trim().max(4000).optional(),
});
export type CreateRunInput = z.infer<typeof createRunSchema>;

export const bulkRunSchema = z.object({
  findingIds: z.array(z.string()).min(1).max(1000),
  instructions: z.string().trim().max(4000).optional(),
});
export type BulkRunInput = z.infer<typeof bulkRunSchema>;

export const bulkRunResultSchema = z.object({
  runs: z.array(runSchema),
  skipped: z.array(
    z.object({
      resourceId: z.string(),
      resourceName: z.string(),
      findingCount: z.number().int(),
      reason: z.string(),
    }),
  ),
  deferred: z.number().int(),
});
export type BulkRunResult = z.infer<typeof bulkRunResultSchema>;

export const postMessageSchema = z.object({
  text: z.string().trim().min(1).max(8000),
});

/** One line of the production-readiness report the coordinator hands in with `finish`. */
export const READINESS_STATUSES = ['pass', 'fail', 'skipped', 'recommended'] as const;
export const readinessStatusSchema = z.enum(READINESS_STATUSES);
export type ReadinessStatus = z.infer<typeof readinessStatusSchema>;

export const readinessItemSchema = z.object({
  check: z.string().trim().min(1).max(120),
  status: readinessStatusSchema,
  note: z.string().trim().max(400).default(''),
});
export type ReadinessItem = z.infer<typeof readinessItemSchema>;
export const MAX_READINESS_ITEMS = 40;

export const runEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('status'),
    status: runStatusSchema,
    message: z.string().optional(),
  }),
  // `agent` is the agent that produced the event; events without it belong to the coordinator.
  z.object({ type: z.literal('assistant'), text: z.string(), agent: agentSchema.optional() }),
  z.object({
    type: z.literal('tool_call'),
    id: z.string(),
    name: z.string(),
    input: z.record(z.string(), z.unknown()),
    agent: agentSchema.optional(),
  }),
  z.object({
    type: z.literal('tool_result'),
    id: z.string(),
    output: z.string(),
    isError: z.boolean(),
    agent: agentSchema.optional(),
  }),
  // A message delivered to an agent. `agent` is the recipient; `author` is the operator's email,
  // `openfix` for platform prompts or `coordinator` for tasks handed to the worker.
  z.object({
    type: z.literal('user'),
    text: z.string(),
    author: z.string(),
    agent: agentSchema.optional(),
  }),
  z.object({ type: z.literal('note'), text: z.string() }),
  z.object({ type: z.literal('readiness'), items: z.array(readinessItemSchema) }),
  z.object({ type: z.literal('error'), message: z.string() }),
  z.object({
    type: z.literal('usage'),
    inputTokens: z.number(),
    outputTokens: z.number(),
    agent: agentSchema.optional(),
  }),
]);
export type RunEvent = z.infer<typeof runEventSchema>;

/** The readiness report of the most recent finish; later ones replace earlier ones. */
export function latestReadiness(events: readonly RunEvent[]): ReadinessItem[] {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type === 'readiness') return event.items;
  }
  return [];
}

export const agentOf = (event: RunEvent): AgentName | null => {
  switch (event.type) {
    case 'assistant':
    case 'tool_call':
    case 'tool_result':
    case 'user':
    case 'usage':
      return event.agent ?? 'coordinator';
    default:
      return null;
  }
};

/** Platform and agent-internal authors; every other author is a human operator. */
export const PLATFORM_AUTHORS: readonly string[] = ['openfix', 'coordinator'];

export const runEventRecordSchema = z.object({
  id: z.number().int(),
  runId: z.string(),
  createdAt: isoDateSchema,
  event: runEventSchema,
});
export type RunEventRecord = z.infer<typeof runEventRecordSchema>;

export const runDiffSchema = z.object({
  patch: z.string(),
  files: z.array(
    z.object({
      path: z.string(),
      additions: z.number().int(),
      deletions: z.number().int(),
    }),
  ),
});
export type RunDiff = z.infer<typeof runDiffSchema>;

export const sandboxEntrySchema = z.object({
  name: z.string(),
  type: z.enum(['file', 'dir']),
  size: z.number().int(),
});
export type SandboxEntry = z.infer<typeof sandboxEntrySchema>;

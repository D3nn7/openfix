import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { findings, resources } from './sources';

export const fixRuns = pgTable(
  'fix_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    resourceId: uuid('resource_id')
      .notNull()
      .references(() => resources.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('queued'),
    trigger: text('trigger').notNull(),
    instructions: text('instructions'),
    repoFullName: text('repo_full_name').notNull(),
    baseBranch: text('base_branch').notNull(),
    baseSha: text('base_sha'),
    workBranch: text('work_branch').notNull(),
    sandboxState: text('sandbox_state').notNull().default('none'),
    sandboxName: text('sandbox_name'),
    sandboxExpiresAt: timestamp('sandbox_expires_at', { withTimezone: true }),
    prUrl: text('pr_url'),
    prNumber: integer('pr_number'),
    summary: text('summary'),
    error: text('error'),
    cancelRequested: boolean('cancel_requested').notNull().default(false),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    index('fix_runs_status_idx').on(table.status),
    index('fix_runs_created_idx').on(table.createdAt),
  ],
);

export const fixRunFindings = pgTable(
  'fix_run_findings',
  {
    runId: uuid('run_id')
      .notNull()
      .references(() => fixRuns.id, { onDelete: 'cascade' }),
    findingId: uuid('finding_id')
      .notNull()
      .references(() => findings.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.runId, table.findingId] })],
);

export const runEvents = pgTable(
  'run_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => fixRuns.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('run_events_run_idx').on(table.runId, table.id)],
);

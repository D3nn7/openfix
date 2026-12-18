import type { AnalysisTrace } from '@openfix/shared';
import { index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { findings, resources } from './sources';

/** One AI pre-analysis of an application: which open vulnerabilities can really be fixed. */
export const resourceAnalyses = pgTable(
  'resource_analyses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    resourceId: uuid('resource_id')
      .notNull()
      .references(() => resources.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('queued'),
    trigger: text('trigger').notNull(),
    /** Hash of the findings that were analysed; the same set is not analysed twice. */
    inputHash: text('input_hash').notNull(),
    findingCount: integer('finding_count').notNull().default(0),
    fixable: integer('fixable').notNull().default(0),
    blocked: integer('blocked').notNull().default(0),
    summary: text('summary'),
    error: text('error'),
    /** Prompts and transcript, kept only while developer mode is on. */
    trace: jsonb('trace').$type<AnalysisTrace>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [index('resource_analyses_resource_idx').on(table.resourceId, table.createdAt)],
);

/**
 * What is known about fixing one finding. Only findings that were judged have a row. The row goes
 * away when the finding changes (new version, new fix) so the verdict never outlives its facts.
 */
export const findingAssessments = pgTable('finding_assessments', {
  findingId: uuid('finding_id')
    .primaryKey()
    .references(() => findings.id, { onDelete: 'cascade' }),
  resourceId: uuid('resource_id')
    .notNull()
    .references(() => resources.id, { onDelete: 'cascade' }),
  verdict: text('verdict').notNull(),
  reason: text('reason').notNull(),
  plan: text('plan'),
  /** `analysis` (pre-analysis) or `run` (a fix run could not fix it). */
  source: text('source').notNull(),
  analysisId: uuid('analysis_id').references(() => resourceAnalyses.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

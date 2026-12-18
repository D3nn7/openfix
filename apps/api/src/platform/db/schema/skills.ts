import { boolean, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

export interface SkillSnapshot {
  commitSha: string;
  treeSha: string;
  name: string;
  description: string;
  body: string;
  files: Record<string, string>;
  fetchedAt: string;
}

/** External skills are pinned to a commit; newer versions wait in `pending` until reviewed. */
export const externalSkills = pgTable(
  'external_skills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull().unique(),
    description: text('description').notNull(),
    repo: text('repo').notNull(),
    path: text('path').notNull(),
    ref: text('ref').notNull(),
    commitSha: text('commit_sha').notNull(),
    treeSha: text('tree_sha').notNull(),
    license: text('license'),
    body: text('body').notNull(),
    files: jsonb('files').$type<Record<string, string>>().notNull().default({}),
    enabled: boolean('enabled').notNull().default(false),
    autoApply: boolean('auto_apply').notNull().default(false),
    pending: jsonb('pending').$type<SkillSnapshot | null>(),
    notifiedSha: text('notified_sha'),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('external_skills_repo_path_uq').on(table.repo, table.path)],
);

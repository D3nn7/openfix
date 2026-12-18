import {
  bigserial,
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const notificationTargets = pgTable('notification_targets', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  secretUrls: text('secret_urls').notNull(),
  urlPreviews: jsonb('url_previews').$type<string[]>().notNull().default([]),
  events: jsonb('events').$type<string[]>().notNull().default([]),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const notificationLog = pgTable(
  'notification_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    targetId: uuid('target_id').references(() => notificationTargets.id, {
      onDelete: 'set null',
    }),
    targetName: text('target_name').notNull(),
    event: text('event').notNull(),
    title: text('title').notNull(),
    status: text('status').notNull(),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('notification_log_created_idx').on(table.createdAt)],
);

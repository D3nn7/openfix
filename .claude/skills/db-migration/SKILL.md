---
name: db-migration
description: Change the OpenFix database schema with Drizzle and generate a reviewed migration. Use whenever tables or columns change.
---

1. Edit the schema in `apps/api/src/platform/db/schema/*.ts`.
2. Generate: `pnpm --filter @openfix/api db:generate` (creates SQL in `apps/api/drizzle`).
3. Review the SQL. Migrations are forward-only; destructive changes need a two-step rollout.
4. Run `pnpm --filter @openfix/api test` – tests migrate a fresh PGlite database from the SQL files.
5. Commit schema and generated SQL together.

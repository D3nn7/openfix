# Local development instance

A complete OpenFix on your machine: real Postgres, real Apprise, real Docker sandboxes, and the app running from source with hot reload. You go through the actual onboarding wizard and use the product end to end.

Requirements: Node 22, pnpm 10 or 11, Docker (Desktop or Engine) running.

```bash
pnpm install
pnpm dev:infra   # Postgres, Apprise, Docker socket proxy, sandbox image
pnpm dev         # API + worker (one process) and the UI, both with hot reload
```

Open <http://localhost:5173>. The first visit starts the onboarding.

## Onboarding

| Step          | What you need                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Admin account | Any email and a password with at least 12 characters                                                                                                                     |
| Source        | URL and API token of a Coolify instance (Keys & Tokens → API tokens, read access is enough)                                                                              |
| Notifications | An [Apprise URL](https://github.com/caronc/apprise/wiki) such as `ntfy://…`, `discord://…` or `mailto://…`. The local Apprise is already wired, use "Send test" to check |
| LLM           | Provider, base URL, model and API key                                                                                                                                    |
| GitHub App    | Created via GitHub's manifest flow. GitHub redirects your browser back to `http://localhost:5173`, so localhost works. Install the App on a throwaway repository you own |

Then use it: **Check now** on the overview collects findings, **Fix** on an application's findings starts a run, `docker ps --filter label=openfix.managed=true` shows the sandbox, and the run page shows the chat with the coordinator at full height (the worker's steps fold into one card per delegation) and a side panel with the per-file diff (Changes), the file browser (Files) and the raw coordinator and worker logs (Logs). After the pull request is merged on GitHub the run switches from **PR open** to **Merged**.

## What runs where

| Part                | Address                  | Notes                                                               |
| ------------------- | ------------------------ | ------------------------------------------------------------------- |
| UI (Vite)           | `http://localhost:5173`  | Proxies `/api` to the API                                           |
| API + worker        | `http://localhost:3000`  | `OPENFIX_ROLE=all`, restarts on file changes                        |
| Postgres 17         | `localhost:5432`         | user, password and database `openfix`                               |
| Apprise API         | `http://localhost:8000`  | Stateless, nothing is stored                                        |
| Docker socket proxy | `localhost:2375`         | Containers, exec, images, networks and builds; bound to `127.0.0.1` |
| Sandbox image       | `openfix-sandbox:latest` | Built from `docker/sandbox.Dockerfile`                              |
| App data            | `apps/api/data`          | Encryption key, repository workspaces                               |

All infrastructure ports are bound to `127.0.0.1` only.

## Configuration

`.env.development` holds the local defaults and is committed. Put personal overrides in `.env.development.local` (git-ignored), for example:

```bash
LOG_LEVEL=debug
GITHUB_API_URL=https://github.example.com/api/v3   # GitHub Enterprise Server
GITHUB_WEB_URL=https://github.example.com
```

`APP_URL` must be the exact URL you open in the browser, otherwise the Origin check rejects logins and writes.

## Everyday commands

```bash
pnpm dev:infra:down   # stop the containers, keep all data
pnpm dev:reset        # stop and delete containers, volumes and apps/api/data, then onboard again
pnpm verify           # typecheck, lint, format check, tests, build
pnpm test             # tests only
pnpm --filter @openfix/api cli reset-admin-password --generate   # recover the admin password (add --offline with the embedded DB)
OPENFIX_DEVELOPER_MODE=true pnpm dev   # keep prompts and transcripts, enable exports (or Settings → Developer)
pnpm --filter @openfix/api exec vitest run src/modules/fixes   # one folder
pnpm db:generate      # after editing apps/api/src/platform/db/schema
```

Inspect the database with `psql postgres://openfix:openfix@localhost:5432/openfix`. Migrations run automatically when the API starts; review generated SQL in `apps/api/drizzle` and commit it (skill `db-migration`).

Tests need no Docker, no Postgres and no network: the database is in-memory PGlite, sandboxes use `LocalSandboxRuntime`, HTTP is faked. Shared helpers live in `apps/api/src/test`.

## Troubleshooting

| Symptom                                         | Cause / fix                                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Login or saving fails with 403                  | `APP_URL` does not match the URL in the browser (scheme, host and port)                                                              |
| API fails at start with a connection error      | Infra is not running: `pnpm dev:infra`                                                                                               |
| Port 5432, 8000 or 2375 already in use          | Stop the other service (a local Postgres is the usual one)                                                                           |
| Overview: "Sandbox runtime" unreachable         | Docker is not running or the proxy container is down. On macOS enable "Allow the default Docker socket to be used" in Docker Desktop |
| Fix run fails with "image not found"            | `docker compose -f docker-compose.dev.yml build sandbox-image`                                                                       |
| `401` in the browser console before login       | Expected, the UI checks the session on load                                                                                          |
| Everything looks stale after switching branches | `pnpm dev:reset` and onboard again                                                                                                   |

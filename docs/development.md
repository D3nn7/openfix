# Local development

Everything below runs on your machine with Node 22 and pnpm 10 or 11. Docker is only needed for the optional real-backend setup.

```bash
pnpm install
```

## 1. Demo instance (no external services)

The fastest way to see and click through OpenFix:

```bash
pnpm demo
```

Open <http://localhost:5173> and log in with `admin@example.com` / `correct-horse-battery`.

`pnpm demo` starts the API (port 3000) and the Vite dev server (port 5173) with hot reload for the UI. The API is pre-filled with:

- a Coolify source with 5 applications/services and 7 open findings (one resource is excluded)
- two notification targets, LLM and GitHub App settings
- two finished fix runs: one with a pull request, one awaiting approval (live sandbox, diff and file browser work)

Everything external is replaced:

| Real           | In the demo                                                        |
| -------------- | ------------------------------------------------------------------ |
| Postgres       | in-memory database, reset on every start                           |
| Coolify        | seeded findings, "Check now" does nothing                          |
| LLM            | scripted agent (lists files, writes `SECURITY_NOTES.md`, finishes) |
| GitHub App     | fake installation, fake pull request URL                           |
| Apprise        | prints `[demo] notification …` to the terminal                     |
| Docker sandbox | temp directory on your machine (`LocalSandboxRuntime`)             |

Starting a fix from the UI works end to end: the job runs the real pipeline (clone a local demo repo, agent loop, patch, commit, push to a local bare repo) with the scripted agent.

Options:

| Variable       | Default                 | Effect                                        |
| -------------- | ----------------------- | --------------------------------------------- |
| `DEMO_EMPTY=1` | –                       | Start empty to walk through the setup wizard  |
| `PORT`         | `3000`                  | API port                                      |
| `APP_URL`      | `http://localhost:5173` | Browser origin of the UI (must match exactly) |
| `LOG_LEVEL`    | `warn`                  | API log level                                 |

Code: `apps/api/src/dev/` (`demo.ts` entry, `demo-seed.ts` data, `demo-fakes.ts` fake LLM/GitHub/notifications). Edit `demo-seed.ts` to change the sample data.

Only the API part of the demo: `pnpm --filter @openfix/api demo`.

## 2. Real dev instance

```bash
APP_URL=http://localhost:5173 pnpm dev
```

- API on <http://localhost:3000> with an embedded database in `apps/api/data` (delete the folder to reset), UI on <http://localhost:5173>.
- `APP_URL` must be the exact URL you open in the browser, otherwise the Origin check rejects logins and every write request.
- The first visit opens the setup wizard. You need a reachable Coolify instance and API token for the source step.
- Use a real Postgres instead with `DATABASE_URL=postgres://user:pass@localhost:5432/openfix`. Migrations run on start.

### Optional: real Apprise, Docker sandboxes

```bash
docker run -d --name openfix-apprise -p 127.0.0.1:8000:8000 caronc/apprise:latest

docker run -d --name openfix-docker-proxy -p 127.0.0.1:2375:2375 \
  -e CONTAINERS=1 -e EXEC=1 -e IMAGES=1 -e NETWORKS=1 -e POST=1 \
  -v /var/run/docker.sock:/var/run/docker.sock:ro \
  tecnativa/docker-socket-proxy:0.3.0

docker build -f docker/sandbox.Dockerfile -t openfix-sandbox:latest .
```

Start the dev server with the matching endpoints:

```bash
APP_URL=http://localhost:5173 APPRISE_URL=http://localhost:8000 \
DOCKER_PROXY_HOST=localhost DOCKER_PROXY_PORT=2375 pnpm dev
```

Without the proxy the dashboard shows "Sandbox runtime" as unreachable and fix runs fail at start. Everything else keeps working.

### GitHub App

The setup creates the App through GitHub's manifest flow. GitHub redirects your browser back to `APP_URL`, so `http://localhost:5173` works. Pull requests need the App installed on the target repositories.

## 3. Tests and checks

```bash
pnpm verify                                   # typecheck, lint, format check, tests, build
pnpm test                                     # all unit and integration tests
pnpm --filter @openfix/api test               # API only
pnpm --filter @openfix/api exec vitest run src/modules/fixes   # one folder
pnpm --filter @openfix/web test               # UI helpers
pnpm format                                   # auto-format
```

Tests need no Docker, no Postgres and no network: the database is in-memory PGlite, sandboxes use `LocalSandboxRuntime`, HTTP is faked. Shared helpers live in `apps/api/src/test`.

## 4. Database changes

```bash
pnpm db:generate     # after editing apps/api/src/platform/db/schema
```

Review the generated SQL in `apps/api/drizzle` and commit it (skill `db-migration`).

## Troubleshooting

| Symptom                                                      | Cause / fix                                                                   |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Login or saving fails with 403                               | `APP_URL` does not match the URL in the browser (scheme, host and port)       |
| `401` in the browser console before login                    | Expected, the UI checks the session on load                                   |
| `EADDRINUSE`                                                 | Port 3000 or 5173 is taken: stop the other process or set `PORT` (API)        |
| UI shows the wrong data after switching between demo and dev | Hard-reload the page, the session cookie belongs to the previous API instance |
| Dashboard: Apprise or Sandbox runtime unreachable            | Expected without the optional containers above                                |

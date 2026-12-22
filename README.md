# OpenFix

Autonomous, AI-assisted code fixing. OpenFix collects problems from your infrastructure (Coolify deployments and vulnerabilities today, SonarQube/SonarCloud next), notifies you via [Apprise](https://github.com/caronc/apprise), and fixes the code in isolated Docker sandboxes that end in GitHub pull requests.

## Features

- **Sources** – modular `IssueSource` interface; Coolify first (deployment health + vulnerabilities).
- **Scheduler** – health checks every 15 min, security checks every 24 h (both configurable).
- **Notifications** – any Apprise target, per-event selection (new findings, check failures, fix lifecycle, limits).
- **Fix runs** – one sandbox container per run with two agents: a **coordinator** that talks to you (plans, reviews, asks questions) and a **worker** that only executes what the coordinator delegates. Configurable LLM (OpenAI-compatible or Anthropic), general system prompt, a Claude-like full-height chat as the main view with a side panel for the per-file diff, the file browser and per-agent logs. A run waits for your answer when the coordinator asks, and notifies you via `fix.needs_input`. A run ends as **PR open**; OpenFix checks the pull request every few minutes and marks it **Merged** or **PR closed**.
- **Audit-first fixes** – every run follows the same phases: take stock (stack, how the app is built and deployed, a baseline of build/tests/lint before any change), audit, fix, verify, and a production-readiness report. The agents also read the **deployment** (Coolify application settings, environment variable _names_ only, latest deployment status) and the repository's Dockerfile and compose files. Scope: findings and deployment errors are fixed, files that are touched anyway are hardened, everything else becomes a recommendation in the pull request.
- **Only fix what can be fixed** – a fix run does not force every CVE: deep or transitive dependencies whose parent pins a vulnerable range, peer-range conflicts, major bumps and fixes that break build or tests are left alone and listed under "Not fixed" in the pull request, with the reason. Before that, an optional **pre-analysis** (an AI agent with read-only access to the repository, run after each change of an application and on demand) judges the open vulnerabilities. What cannot be fixed shows up as "cannot be fixed now" on the overview and the findings page, with the reason and a "Try again" button; what can be fixed gets a short plan for the run. It can be switched off per application (Applications → Details). Findings the source reports without a fixed version are handled the same way.
- **Hardened images** – optional (Settings → Fixing): runs try to move Dockerfile base images to a hardened registry (default Docker Hardened Images on `dhi.io`, the registry host is configurable) and keep the old image when an equivalent does not exist or cannot be pulled. The overview and each application show whether hardened images are used (hardened, partly, standard, unknown); OpenFix reads the Dockerfile from GitHub and checks again every day. `dhi.io` needs a Docker login: save the user name and access token in the same panel (stored encrypted, used only by the worker for test builds, never given to the sandbox). Your Coolify server needs the same login to deploy such images.
- **Developer mode** – optional (Settings → Developer, or `OPENFIX_DEVELOPER_MODE=true`) to improve the agents, prompts, skills and code. While it is on, runs and pre-analyses keep the system prompts, model settings, step limits and skills they started with, and analyses keep the full agent transcript. Run and analysis pages then offer an export (Markdown report or JSON), and Settings → Developer downloads a whole time range as one JSON file. Every export carries diagnostics: tool-error rate, repeated failing commands, hit step limits, runs without a conclusion, findings the agent could not fix, analyses that were too optimistic. Nothing extra is kept while it is off.
- **Docker testing** – the worker can build the repository's image and start it in a throwaway, hardened container (no mounts, no capabilities, own network, memory/CPU/PID limits), probe a health URL and read the logs. Uses the classic builder: Dockerfiles that need BuildKit-only syntax are reported as skipped. Can be turned off under Settings → Fixing.
- **Skills** – built-in playbooks plus external skills from GitHub (for example Superpowers, Trail of Bits, Ponytail). External skills are pinned to a commit, start disabled, only their text files are read and nothing in them is executed. Updates are checked once a day, you get a notification and review a diff before the new version is used (auto-apply is optional per skill, off by default).
- **Auto-fix** – off by default; severity threshold, concurrency and daily limits.
- **GitHub App** – created through the manifest flow in the UI (under your user or an organization), pull requests by default (can be switched to manual approval). Several organizations and users can be connected: the app is created public by default so it can be installed on other accounts, and OpenFix only uses accounts you switch on under Settings → GitHub. A new app starts with no account allowed; installing through the link in that panel allows the account right away.
- **Exclusions** – exclude applications/deployments from fixing (e.g. third-party apps).
- **UI** – flat, angular dark-violet interface with a mint accent (shadcn/ui, light variant, AA contrast, ASCII and subtle animation as accents). Findings are grouped and filterable per application, can be selected in bulk (fix, ignore, mute for N days) and link to NVD, CVE.org, OSV and GitHub advisories with details from OSV; vulnerabilities that cannot be fixed now (no upstream fix, or blocked according to the pre-analysis) are listed apart with the reason and not counted (setting, on by default); applications are cards with a detail view. "Fix all" starts one run and one pull request per application (globally, per application, or for a selection).

## Architecture

```
┌─────┐   /api    ┌─────┐        ┌──────────┐
│ web │ ────────► │ api │ ─────► │ postgres │
└─────┘           └──┬──┘        └────▲─────┘
                     │ jobs           │
                  ┌──▼────┐           │
                  │worker │ ──────────┘
                  └──┬────┘
        ┌────────────┼───────────────┐
        ▼            ▼               ▼
   ┌────────┐  ┌─────────────┐  ┌──────────┐
   │apprise │  │docker-proxy │  │ GitHub   │
   └────────┘  └──────┬──────┘  └──────────┘
                      ▼
               sandbox containers (no secrets, own network)
```

| Path              | Purpose                                                                |
| ----------------- | ---------------------------------------------------------------------- |
| `packages/shared` | zod contracts (DTOs, enums, event catalog) shared by API and web       |
| `apps/api`        | Fastify API + scheduler + job worker (`OPENFIX_ROLE=api\|worker\|all`) |
| `apps/web`        | React + Vite UI                                                        |
| `docker/`         | Dockerfiles for api/worker, web (nginx) and the sandbox image          |

## Quick start (standalone)

Requirements: Docker with Compose v2.

```bash
cp .env.example .env
# set POSTGRES_PASSWORD (URL-safe, e.g. `openssl rand -hex 24`) and APP_URL
docker compose up -d --build
```

Open `APP_URL` (default `http://localhost:8080`) and follow the setup wizard: admin account → Coolify source → notifications → LLM → GitHub App.

`sandbox-image` builds the sandbox image on the Docker host and exits; that is expected.

## Coolify

1. Create a new resource from this repository with the **Docker Compose** build pack.
2. Set the compose file location to `/docker-compose.coolify.yml`.
3. Assign your domain to the `web` service (port 80). Coolify provides `SERVICE_URL_WEB` and `SERVICE_PASSWORD_POSTGRES`.
4. Deploy and run the setup wizard.

The stack mounts the host Docker socket **only** into `docker-proxy`; `api` and `worker` reach it over an internal network.

## Recover the admin password

There is no "forgot password" mail: whoever can run a command next to the database can reset it. In the `api` container (on Coolify: the terminal of the `api` service):

```bash
docker compose exec api node dist/cli.js reset-admin-password
```

The command asks for the new password twice (at least 12 characters), changes it and signs all sessions of the account out. Options: `--generate` prints a random password once, `--password-stdin` reads it from stdin (use `docker compose exec -T`), `--email` picks the account if there are several. With the embedded database (no `DATABASE_URL`) stop OpenFix first and add `--offline`. In development: `pnpm --filter @openfix/api cli reset-admin-password`.

## Configuration

Everything day-to-day is configured in the UI (sources, schedule, notifications, LLM, prompt, auto-fix, GitHub App). Environment variables only cover infrastructure:

| Variable                                  | Default                  | Description                                                                                     |
| ----------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------- |
| `OPENFIX_ROLE`                            | `all`                    | `api`, `worker` or `all`. Split roles require `DATABASE_URL`.                                   |
| `DATABASE_URL`                            | –                        | Postgres URL. Without it an embedded database in `DATA_DIR` is used.                            |
| `DATA_DIR`                                | `./data`                 | Persistent data (secret key, embedded DB, workspaces). Shared by api and worker.                |
| `SECRET_KEY`                              | –                        | Base64 of 32 bytes. Empty: a key file is created in `DATA_DIR`.                                 |
| `APP_URL`                                 | `http://localhost:8080`  | Public URL of the UI. Used for the Origin check, secure cookies and GitHub callbacks.           |
| `TRUST_PROXY_HOPS`                        | `0`                      | Reverse proxies in front of the API. The compose files set `1` (nginx), Coolify `2`.            |
| `APPRISE_URL`                             | `http://apprise:8000`    | Apprise API.                                                                                    |
| `DOCKER_PROXY_HOST` / `DOCKER_PROXY_PORT` | `docker-proxy` / `2375`  | Docker socket proxy.                                                                            |
| `SANDBOX_IMAGE`                           | `openfix-sandbox:latest` | Image used for fix sandboxes.                                                                   |
| `SANDBOX_NETWORK`                         | `openfix-sandbox`        | Network sandboxes join (created on demand).                                                     |
| `GITHUB_API_URL` / `GITHUB_WEB_URL`       | github.com               | Override for GitHub Enterprise Server.                                                          |
| `OPENFIX_DEVELOPER_MODE`                  | `false`                  | Forces developer mode on. Set it on the API and the worker. Otherwise use Settings → Developer. |
| `LOG_LEVEL`                               | `info`                   | pino log level.                                                                                 |

## Security model

- Secrets (tokens, API keys, GitHub private key) are stored AES-256-GCM encrypted and never returned by the API.
- Sandboxes receive **no secrets**: the worker clones with a short-lived installation token, copies the workspace into the container and applies the resulting patch itself. Containers run unprivileged with all capabilities dropped, memory/CPU/PID limits and `no-new-privileges`.
- The Docker socket proxy exposes only containers, exec, images, networks and image builds (`BUILD`, needed for Docker testing). Access to it is still powerful; keep the `docker-api` network internal and do not publish the proxy port. Docker testing only runs a fixed set of operations from the worker (build, run, probe, clean up) with limits and labels; the agent never talks to Docker directly and the test containers have no mounts, no capabilities and no access to OpenFix services. Turn it off under Settings → Fixing if you do not want builds on the Docker host.
- External skills are text the agents follow, so they are treated as untrusted input: pinned to a commit hash, disabled until you enable them, limited to text files (no scripts), shown as a diff before an update is applied and unable to override the platform rules. Anonymous GitHub API access is used (60 requests per hour); enabling many skills can hit that limit, the next check simply retries.
- The hardened registry login is saved encrypted like every other secret and only passed to the Docker builder on the worker host for test builds. It is never part of a prompt, a log or an event, and the sandbox does not get it. The pre-analysis sandbox has read-only tools only (no file writes, no git, no Docker).
- Sandboxes can reach the internet (package installs) but not the OpenFix services: they live in their own network.
- A public GitHub App can be installed by anyone, so OpenFix keeps an allowlist of accounts: repositories of accounts that are not switched on are never cloned or pushed to. Apps connected before the allowlist existed keep using all their installations until you change it. If you prefer a private app, untick the option when creating it (it then only works for its owner).
- Developer mode exports contain repository excerpts, prompts and command output. Every export passes through a redaction step that masks common credential formats (GitHub and API tokens, private keys, passwords in URLs and assignments, `Authorization` headers), but that is best effort: read an export before you share it. Exports need a login and are refused while the mode is off. Prompts, transcripts and settings are only kept for runs and analyses that start while it is on.
- Single admin account, cookie sessions, Origin check on state-changing requests, login rate limiting.

## Development

```bash
pnpm install
pnpm dev:infra  # Postgres, Apprise, Docker socket proxy, sandbox image
pnpm dev        # API + worker + UI with hot reload on http://localhost:5173
pnpm verify     # typecheck, lint, format check, tests, build
```

This is a full local instance including the onboarding wizard. Details, configuration and troubleshooting: [docs/development.md](docs/development.md).

- Migrations: `pnpm db:generate` after schema changes.
- New findings source: skill `add-source`. New notification event: skill `add-notification-event`.
- Specialist agents (`.claude/agents`) and skills (`.claude/skills`) support backend, frontend, devops, testing and security review work; see `CLAUDE.md` for conventions.

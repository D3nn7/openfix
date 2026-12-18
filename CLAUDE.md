# OpenFix

Autonomous, AI-assisted code fix platform. Collects problems (Coolify deployments, vulnerabilities, later SonarQube/SonarCloud), notifies via Apprise, and fixes code in isolated Docker sandboxes that end in GitHub pull requests.

## Layout

- `packages/shared` – zod contracts shared by API and web (single source of truth for DTOs, enums, event catalog)
- `apps/api` – Fastify API, scheduler and job worker (same code base, role selected via `OPENFIX_ROLE=api|worker|all`)
- `apps/web` – React + Vite UI (own flat, angular design: dark violet with a mint accent, no gradients, shadcn/ui and Tailwind; ASCII and animation as accents)
- `docker/` – Dockerfiles; `docker-compose.yml` (standalone), `docker-compose.coolify.yml` (Coolify)

## Conventions

- English code, identifiers and UI. Comments only when the why is non-obvious.
- TypeScript strict, no `any`, no non-null assertions, no `console` (use the logger).
- Feature modules under `apps/api/src/modules/<name>`: `*.routes.ts` (HTTP only), `*.service.ts` (logic), `*.repo.ts` (DB), ports as interfaces next to their consumer.
- Validate every boundary with zod schemas from `@openfix/shared`.
- Secrets are never returned by the API; they are stored AES-256-GCM encrypted. The sandbox never receives secrets.
- Skills: built-ins live in `apps/api/src/modules/skills/builtin` (agent playbooks, plain text). External skills are pinned rows in `external_skills`; they are data for the agents, never executed, and updates need a reviewed diff unless auto-apply is on. Docker testing goes through the worker-side `DockerTestRunner` only (fixed allowlist, no agent access to the socket).
- Fixability: per-finding verdicts (`finding_assessments`: `fixable` / `blocked`, source `analysis` or `run`) come from the read-only pre-analysis (`modules/analysis`) or from `unfixed` in a run's `finish`; blocked findings are never started by `start`, `startMany` or auto-fix. Only vulnerabilities can be blocked. Hardened images: the registry login is a stored secret passed to the Docker builder on the worker only (`registryAuth`), never into the sandbox, a prompt or an event.
- Developer mode (`modules/developer`, setting or `OPENFIX_DEVELOPER_MODE`): extra capture (system prompts, model/limits/skills per run phase in `fix_runs.metadata.devTrace`, analysis transcripts in `resource_analyses.trace`) only happens while it is on; exports are built by `ExportService`, gated by `assertEnabled`, always pass through `redactDeep` and carry `diagnose` flags. New captured data must go through the same redaction and stay out of normal API responses.
- New findings sources implement `IssueSource` (see skill `add-source`). New notification events go into the shared event catalog (skill `add-notification-event`).
- UI: reuse the adapters in `apps/web/src/ui` and shadcn components in `apps/web/src/components/ui`; follow skill `ui-design`.

## Commands

- `pnpm verify` – typecheck, lint, format check, tests, build (run before every commit)
- `pnpm --filter @openfix/api db:generate` – generate a migration after schema changes
- `pnpm dev` – API + web in watch mode

## Agents and skills

Specialist agents live in `.claude/agents`, skills in `.claude/skills`. Use `code-reviewer` and `security-reviewer` before finishing larger changes.

import type { Skill } from '../skill';

export const PRODUCTION_READINESS: Skill = {
  name: 'openfix-production-readiness',
  origin: 'builtin',
  description:
    'Stack-independent production-readiness checklist (container, runtime, dependencies, security, operability) with how to check each item and whether to fix it or only recommend it. Use it in the audit phase and for the final readiness report.',
  files: {},
  body: `# Production readiness

Use the checklist in the audit (Phase 1) and for the final report (Phase 4). For every item decide: **pass**, **fail** (and fixed), **recommended** (gap found, not changed) or **skipped** (cannot be checked here, say why). Apply the scope rule of the fix workflow: fix only what you touch anyway, recommend the rest.

## Build and dependencies

- Reproducible install from a lockfile that is in sync with the manifest.
- No dependency with a known critical/high vulnerability that has a fix (check with the package manager's audit command when it exists offline-friendly: \`npm audit --omit=dev\`, \`pip-audit\`, \`cargo audit\`, \`govulncheck\`).
- Runtime version is declared (engines, .tool-versions, .nvmrc, go.mod, pyproject) and matches the image.
- Build, tests and linters pass as on the baseline or better.

## Container

- Pinned, maintained base image; small variant where the stack allows (slim, alpine only when native deps allow).
- Multi-stage when there is a build step; only runtime files in the final stage; \`.dockerignore\` present.
- Non-root user; no secrets baked into layers; no package manager caches left behind.
- Health check defined and working; \`EXPOSE\` matches the listening port.
- Exec-form start command; handles SIGTERM and exits cleanly; init process when needed.

## Runtime behaviour

- Listens on 0.0.0.0 and on the port from the environment (\`PORT\`) with a sane default.
- All configuration through environment variables, documented by name (README or .env.example) without values; the app fails fast with a clear message when a required one is missing.
- Logs go to stdout/stderr, one line per event, no secrets or personal data in them.
- Timeouts on outbound calls and the server; no unbounded memory growth by design (queues, caches).
- Database migrations are explicit and safe to run twice; the app does not start serving before its dependencies are reachable or retries sensibly.

## Security

- No secrets, tokens or keys in the repository, including history you can see and example files.
- Dependencies and base image free of known fixable critical/high vulnerabilities.
- No debug mode, no default credentials, no permissive CORS or admin endpoints exposed by default.
- Input validation at the boundary for anything that reaches a shell, a query or the file system.

## Operability

- A health (and ideally readiness) endpoint exists and does not require auth.
- Version or commit is discoverable (log line at start, header or build arg).
- CI runs build and tests on pull requests.

## How to report

One line per item you actually looked at. Do not pad the list with items that do not apply to the stack. Prefer \`recommended\` with a concrete next step over silently changing things outside the scope.`,
};

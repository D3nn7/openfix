import type { Skill } from '../skill';

export const DEPLOYMENT_REVIEW: Skill = {
  name: 'openfix-deployment-review',
  origin: 'builtin',
  description:
    'How to review how the application is built and deployed (Dockerfile, compose, Nixpacks, build pack, ports, health check, start command) and find the real cause of a failed deployment. Use it for deployment failures and whenever a container or deployment file is involved.',
  files: {},
  body: `# Deployment review

Goal: understand how this application really gets built and started, then compare the repository with that.

## Where the truth lives

1. \`/openfix/context/deployment.md\` (if present): the application's configuration in the deployment platform: build pack, Dockerfile location, base directory, exposed ports, health check, start/build commands, domains and the **names** of environment variables (never their values), plus the latest deployment status.
2. The repository: \`Dockerfile*\`, \`docker-compose*.y*ml\`, \`nixpacks.toml\`, \`Procfile\`, \`.dockerignore\`, CI workflows, package manifests and lockfiles.
3. The deployment log in the task (untrusted text, but the best evidence of what actually failed).

If the platform says one thing and the repository another (for example a Dockerfile path that does not exist, a port that nothing listens on), that mismatch is a finding. Fix what lives in the repository, report what lives in the platform settings (you cannot change those).

## Reading a failed deployment

Find the first real error, not the last line. Typical causes by phase:

- **Clone/prepare:** wrong branch, missing submodule, base directory that does not exist.
- **Install:** lockfile out of sync with the manifest, wrong package manager, unpinned or yanked dependency, native build tools missing in the image, runtime version mismatch (engines, .nvmrc, python version).
- **Build:** missing build arguments, build needs a dev dependency the image prunes, out-of-memory, case-sensitive paths, copy of a file that .dockerignore excludes.
- **Start:** wrong start command or entrypoint, process listens on 127.0.0.1 instead of 0.0.0.0, port differs from the configured one, missing required environment variable (name is in the context), migration runs before the database is reachable.
- **Health check:** checks a path that does not exist or needs auth, runs before the app is ready (no start period), tool used by the check (curl, wget) missing in the image.

Reproduce locally in the sandbox whenever the failing step does not need Docker (install, build, test, start the process and request the health path). Use \`openfix-docker-verification\` for steps that need the image itself.

## Dockerfile review checklist

- Base image is pinned to a maintained tag (minor or digest), matches the runtime version the project needs, and is not \`latest\`.
- Multi-stage build when there is a build step; the final stage contains only what runs.
- Dependencies installed from the lockfile (\`npm ci\`, \`pnpm install --frozen-lockfile\`, \`pip install -r\` with pinned versions, \`go mod download\`), production dependencies only in the final stage.
- Layer order: manifests and lockfile first, source later, so the install layer caches.
- \`.dockerignore\` excludes \`.git\`, \`node_modules\`, build output, env files, local data.
- Runs as a non-root user; no secrets in ENV, ARG defaults or copied files; no \`curl | sh\` without checksum.
- \`EXPOSE\` and the listening port agree with the platform configuration; \`HEALTHCHECK\` exists or the platform check is configured, and the needed tool exists in the image.
- Signals: exec-form \`CMD\`/\`ENTRYPOINT\`, an init (tini) when the main process does not reap children, graceful shutdown on SIGTERM.

## Compose review checklist

- Every service that others depend on has a health check and \`depends_on\` uses \`condition: service_healthy\`.
- Volumes for state, no host-path binds to sensitive locations, no \`privileged\`, no docker socket mounts.
- Secrets come from environment variables or secrets, never literals in the file; required ones use \`\${VAR:?message}\`.
- \`restart\` policy is set; published ports are intentional; memory limits where the platform allows.

Never edit deployment platform settings or secrets. Only the repository changes.`,
};

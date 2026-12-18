import type { Skill } from '../skill';

export const HARDENED_IMAGES: Skill = {
  name: 'openfix-hardened-images',
  origin: 'builtin',
  description:
    'How to switch the base images of a Dockerfile to hardened images from the configured registry (Docker Hardened Images by default) and verify the result. Load it when the task says hardened images are enabled and the repository builds a container image.',
  requires: 'docker',
  files: {},
  body: `# Hardened base images

Applies only when the task says hardened images are enabled. It names the registry (default \`dhi.io\`, Docker Hardened Images). Hardened images are minimal: few packages, no package manager and no shell in the runtime variants, a non-root user by default. They ship far fewer vulnerabilities than the general-purpose images.

Switching is an attempt, not an obligation. Keep the change only when the application still builds and starts.

## Procedure

1. List every \`FROM\` of the Dockerfile that gets deployed (also build contexts of compose files). Note which stage is the final one.
2. For each image pick the hardened equivalent in the configured registry: same product and the same major version, for example \`node:22-bookworm-slim\` becomes \`<registry>/node:22\`. The platform cannot list tags for you: try the most likely tag with \`docker_build\` and read the pull error if it fails (not found, unauthorized).
3. Multi-stage builds: the build stage needs a shell and a package manager, so use the \`-dev\` variant there (for example \`<registry>/node:22-dev\`); the final stage uses the plain variant.
4. The plain (runtime) variant has no shell and no package manager:
   - No \`RUN\` in the final stage that needs a shell, apt, apk or pip. Do that work in the build stage and \`COPY --from\` the result.
   - \`ENTRYPOINT\` and \`CMD\` in exec form (JSON array), no shell form.
   - It runs as a non-root user: set ownership with \`COPY --chown\`, keep writable directories writable for that user, listen on ports above 1024.
   - \`HEALTHCHECK\` commands that use curl or wget will not work; use a check the application provides or leave it to the platform.
5. Verify with \`docker_build\` and \`docker_run\` (see \`openfix-docker-verification\`). If it fails for a reason other than a missing tag and two attempts do not fix it, revert to the original image and report why.
6. If docker testing is not available you cannot verify the switch: do not make it, list it as recommended.
7. If the registry answers "unauthorized" or "denied", the login is missing in the OpenFix settings: do not change the Dockerfile, report the check as skipped with that reason.

## Rules

- Never write credentials into any file. The deployment platform must be able to pull from the registry as well; say in the readiness note when it needs a login for it.
- Switch base images only. Do not restructure the application.
- Record the outcome in the readiness report as "Hardened base images" (pass, skipped, fail or recommended) with the evidence.`,
};

import type { Skill } from '../skill';

export const DOCKER_VERIFICATION: Skill = {
  name: 'openfix-docker-verification',
  origin: 'builtin',
  description:
    'How to test a container image for real: lint the Dockerfile in the sandbox, then build it and run it with the docker_build and docker_run tools and judge the result. Use it whenever a Dockerfile, compose file, start command or port changed.',
  requires: 'docker',
  files: {},
  body: `# Docker verification

The sandbox has no Docker daemon. Testing happens in two steps.

## 1. Static checks (worker, in the sandbox)

- \`hadolint Dockerfile\` (installed in the sandbox). Fix errors you introduced; report warnings you did not touch.
- \`docker compose config\` is not available; read compose files carefully instead and check that every referenced file, build context and variable exists.

## 2. Real build and run (platform tools)

The platform builds and runs containers on a separate, isolated network with fixed limits. You cannot pass your own flags: there is no privileged mode, no volume mounts, no host network and no secrets.

- \`docker_build\`: builds the image from a directory of /workspace. Arguments: \`context\` (relative directory, default \`.\`), \`dockerfile\` (relative to the context, default \`Dockerfile\`), \`build_args\` (non-secret values only), \`target\` (optional stage). Returns success or the build log tail. A failing build is a real finding: read the first error, not the last line.
- \`docker_run\`: starts the image just built and watches it. Arguments: \`env\` (non-secret dummy values for names the application requires), \`port\` (the port the application listens on), \`health_path\` (HTTP path, optional), \`wait_seconds\` (how long to observe, default 30). Returns: still running or exit code, a log tail, and the HTTP result of the health path from inside the test network.

## Judging the result

- Build fails: fix the cause, rebuild. Do not weaken the Dockerfile to make it pass (no removing the non-root user, no skipping lockfile checks).
- Container exits right away with an error about a missing configuration value or an unreachable database/service: that is expected without real configuration. Judge by the log whether the application got far enough to start (it parsed its config, tried to connect). Report it as "started, needs configuration" and not as a failure of your change.
- Container exits with a crash, import error, wrong entrypoint or permission error (typical after switching to a non-root user: file ownership, writable directories): your change broke something, fix it.
- Container keeps running and the health path answers 2xx/3xx: pass. Running but unreachable: wrong port or listening on 127.0.0.1.

Always remove nothing manually: the platform cleans up the test containers and images when the run ends. Record in the readiness report which of build, start and health you actually verified.`,
};

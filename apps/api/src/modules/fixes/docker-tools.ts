import path from 'node:path';
import { Readable } from 'node:stream';
import { extract, pack } from 'tar-stream';
import { z } from 'zod';
import type { ToolDefinition } from '../llm/types';
import type { DockerTestRunner, RegistryAuth } from '../sandbox/docker-test';
import { WORKSPACE, type SandboxRuntime } from '../sandbox/sandbox.runtime';
import { truncateMiddle } from './text';
import type { ToolResult } from './tools';

/** What the worker's `docker_build` and `docker_run` tools call. */
export interface DockerTesting {
  build(input: unknown): Promise<ToolResult>;
  run(input: unknown): Promise<ToolResult>;
}

export const DOCKER_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'docker_build',
    description:
      'Build a Docker image from a directory of /workspace on an isolated builder (the sandbox has no Docker). Returns success or the tail of the build log. Needs the classic Dockerfile syntax: Dockerfiles that use BuildKit-only features (RUN --mount, heredocs, COPY --link/--chmod) are reported as not buildable here. Use it after you changed a Dockerfile, compose build context or start command.',
    inputSchema: {
      type: 'object',
      properties: {
        context: {
          type: 'string',
          description: 'Build context directory, relative to /workspace. Default ".".',
        },
        dockerfile: {
          type: 'string',
          description: 'Dockerfile path relative to the context. Default "Dockerfile".',
        },
        build_args: {
          type: 'object',
          description: 'Non-secret build arguments as name/value pairs.',
          additionalProperties: { type: 'string' },
        },
        target: { type: 'string', description: 'Optional build stage to stop at.' },
      },
    },
  },
  {
    name: 'docker_run',
    description:
      'Start the image built by docker_build in an isolated network with fixed resource limits (no mounts, no privileges, no secrets) and watch it. Returns whether it keeps running, the exit code, a log tail and the result of an optional HTTP health request. The container is removed afterwards.',
    inputSchema: {
      type: 'object',
      properties: {
        env: {
          type: 'object',
          description:
            'Dummy, non-secret values for environment variables the application requires.',
          additionalProperties: { type: 'string' },
        },
        port: {
          type: 'integer',
          description: 'Port the application listens on (needed for the health request).',
        },
        health_path: {
          type: 'string',
          description: 'HTTP path to request, for example "/health".',
        },
        wait_seconds: { type: 'integer', description: 'How long to watch (5-120, default 30).' },
      },
    },
  },
];

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const envRecord = (max: number) =>
  z
    .record(z.string().regex(ENV_NAME, 'Invalid variable name'), z.string().max(1000))
    .refine((value) => Object.keys(value).length <= max, `At most ${max} entries`);

const buildInput = z.object({
  context: z.string().trim().max(200).optional(),
  dockerfile: z.string().trim().max(200).optional(),
  build_args: envRecord(30).optional(),
  target: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.-]{1,64}$/, 'Invalid target name')
    .optional(),
});

const runInput = z.object({
  env: envRecord(50).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  health_path: z
    .string()
    .trim()
    .regex(/^\/[\w\-./?=&%:~+,@]{0,200}$/, 'The health path must start with / and be a plain path')
    .optional(),
  wait_seconds: z.number().int().min(5).max(120).optional(),
});

const MAX_DOCKERFILE_BYTES = 512 * 1024;
export const MAX_CONTEXT_BYTES = 300 * 1024 * 1024;
const EXCLUDED_SEGMENTS = new Set(['.git', 'node_modules', '.venv', '__pycache__']);

/** Syntax only BuildKit understands; the platform builder is the classic one. */
const BUILDKIT_ONLY: Array<[RegExp, string]> = [
  [
    /^\s*RUN\s+(?:--\w+(?:=\S+)?\s+)*--(?:mount|network|security)\b/i,
    'RUN --mount/--network/--security',
  ],
  [
    /^\s*(?:COPY|ADD)\s+(?:--\w+(?:=\S+)?\s+)*--(?:link|chmod|parents|exclude|checksum|keep-git-dir)\b/i,
    'COPY/ADD --link/--chmod/--parents/--exclude/--checksum',
  ],
  [/^\s*(?:RUN|COPY|ADD)\b.*<<-?\s*['"]?\w+/i, 'heredoc'],
];

export function findBuildKitOnlySyntax(dockerfile: string): string | null {
  const lines = dockerfile.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    for (const [pattern, label] of BUILDKIT_ONLY) {
      if (pattern.test(lines[index] ?? '')) return `${label} (line ${index + 1})`;
    }
  }
  return null;
}

function isExcluded(name: string): boolean {
  return name
    .replace(/^\.\//, '')
    .split('/')
    .some((segment) => EXCLUDED_SEGMENTS.has(segment));
}

/** Drops dependency folders and VCS data from the build context and enforces a size limit. */
export function filterContext(source: Readable, maxBytes = MAX_CONTEXT_BYTES): Readable {
  const out = pack();
  const parser = extract();
  let total = 0;
  parser.on('entry', (header, stream, next) => {
    if (isExcluded(header.name)) {
      stream.on('end', next);
      stream.resume();
      return;
    }
    total += header.size ?? 0;
    if (total > maxBytes) {
      out.destroy(
        new Error(
          `The build context is larger than ${Math.round(maxBytes / 1024 / 1024)} MB. Add a .dockerignore or build from a smaller directory.`,
        ),
      );
      return;
    }
    stream.pipe(out.entry(header, next));
  });
  parser.on('finish', () => out.finalize());
  parser.on('error', (error) => out.destroy(error));
  source.on('error', (error) => out.destroy(error));
  source.pipe(parser);
  return Readable.from(out);
}

export interface DockerTestingDeps {
  runId: string;
  sandbox: string;
  runtime: SandboxRuntime;
  runner: DockerTestRunner;
  buildTimeoutSeconds: number;
  /** Registry login for pulling hardened base images; used by the builder only. */
  registryAuth?: RegistryAuth | undefined;
}

const tailLines = (text: string, count: number): string =>
  text.trimEnd().split('\n').slice(-count).join('\n');

const seconds = (ms: number): string => `${Math.max(1, Math.round(ms / 1000))}s`;

function underContext(input: string | undefined, fallback: string): string {
  const resolved = path.posix.normalize(path.posix.join(WORKSPACE, input ?? fallback));
  if (resolved !== WORKSPACE && !resolved.startsWith(`${WORKSPACE}/`))
    throw new Error(`Path must be inside ${WORKSPACE}: ${input ?? ''}`);
  return resolved;
}

export function createDockerTesting(deps: DockerTestingDeps): DockerTesting {
  return {
    async build(raw) {
      const input = buildInput.parse(raw);
      const contextDir = underContext(input.context, '.');
      const dockerfile = path.posix.normalize(input.dockerfile ?? 'Dockerfile');
      if (path.posix.isAbsolute(dockerfile) || dockerfile.startsWith('..'))
        throw new Error('The Dockerfile path must be relative to the build context');

      const content = await deps.runtime.readFile(
        deps.sandbox,
        path.posix.join(contextDir, dockerfile),
        MAX_DOCKERFILE_BYTES,
      );
      if (!content) {
        return {
          output: `Dockerfile not found: ${path.posix.join(contextDir, dockerfile).replace(`${WORKSPACE}/`, '')}`,
          isError: true,
        };
      }
      const unsupported = findBuildKitOnlySyntax(content.toString('utf8'));
      if (unsupported) {
        return {
          output: `Build not possible here: the Dockerfile uses BuildKit-only syntax (${unsupported}) and the platform builder is the classic Docker builder. Review the Dockerfile statically (hadolint) and report the build as skipped in the readiness report. Do not remove the feature only to make a build pass.`,
          isError: false,
        };
      }

      const result = await deps.runner.build({
        runId: deps.runId,
        context: filterContext(await deps.runtime.readArchive(deps.sandbox, contextDir)),
        dockerfile,
        buildArgs: input.build_args ?? {},
        target: input.target,
        timeoutMs: deps.buildTimeoutSeconds * 1000,
        registryAuth: deps.registryAuth,
      });
      const log = (count: number): string =>
        `<untrusted_build_log>\n${truncateMiddle(tailLines(result.log, count), 8000)}\n</untrusted_build_log>`;
      if (result.ok) {
        return {
          output: `Build succeeded in ${seconds(result.durationMs)}.\n${log(12)}`,
          isError: false,
        };
      }
      return {
        output: `Build FAILED after ${seconds(result.durationMs)}${result.timedOut ? ' (timed out)' : ''}.\n${log(80)}`,
        isError: true,
      };
    },

    async run(raw) {
      const input = runInput.parse(raw);
      if (input.health_path && !input.port)
        throw new Error('health_path needs the port the application listens on');
      const result = await deps.runner.run({
        runId: deps.runId,
        env: input.env ?? {},
        port: input.port ?? null,
        healthPath: input.health_path ?? null,
        waitSeconds: input.wait_seconds ?? 30,
      });
      if (result.imageMissing)
        return { output: 'There is no image yet. Run docker_build first.', isError: true };

      const lines: string[] = [];
      if (result.state === 'running') {
        lines.push(`The container was still running after ${seconds(result.durationMs)}.`);
      } else {
        lines.push(
          `The container exited with code ${result.exitCode ?? 'unknown'} after ${seconds(result.durationMs)}${result.oomKilled ? ' (killed: out of memory)' : ''}.`,
        );
      }
      let healthy = true;
      if (result.health) {
        const { path: healthPath, ok, status, attempts, error } = result.health;
        healthy = ok;
        lines.push(
          ok
            ? `Health request GET ${healthPath}: ${status} after ${attempts} attempt${attempts === 1 ? '' : 's'}.`
            : `Health request GET ${healthPath} failed after ${attempts} attempt${attempts === 1 ? '' : 's'}: ${status ?? error ?? 'no answer'}.`,
        );
      }
      lines.push(
        `<untrusted_container_log>\n${truncateMiddle(tailLines(result.logs, 60) || '(no output)', 8000)}\n</untrusted_container_log>`,
      );
      const failed = (result.state === 'exited' && result.exitCode !== 0) || !healthy;
      return { output: lines.join('\n'), isError: failed };
    },
  };
}

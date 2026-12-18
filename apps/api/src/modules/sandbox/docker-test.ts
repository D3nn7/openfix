import type { Readable } from 'node:stream';

/**
 * Builds and runs the image of a fix run on the host Docker daemon, outside the sandbox.
 * The agents never talk to Docker; they use tools that call this port with validated input, and
 * the implementation fixes every security-relevant parameter itself.
 */
export interface TestBuildOptions {
  runId: string;
  /** Tar archive of the build context. */
  context: Readable;
  /** Dockerfile path relative to the context. */
  dockerfile: string;
  buildArgs: Record<string, string>;
  target?: string | undefined;
  timeoutMs: number;
  /** Login for the registry the base images come from (hardened images). Never leaves the worker. */
  registryAuth?: RegistryAuth | undefined;
}

export interface RegistryAuth {
  registry: string;
  username: string;
  password: string;
}

export interface TestBuildOutcome {
  ok: boolean;
  timedOut: boolean;
  /** Tail of the build output, or the reason the build could not start. */
  log: string;
  durationMs: number;
}

export interface TestRunOptions {
  runId: string;
  env: Record<string, string>;
  port: number | null;
  healthPath: string | null;
  waitSeconds: number;
}

export interface TestHealth {
  path: string;
  attempts: number;
  ok: boolean;
  /** HTTP status of the last attempt, null when nothing answered. */
  status: number | null;
  error: string | null;
}

export interface TestRunOutcome {
  /** No image was built for this run yet. */
  imageMissing: boolean;
  state: 'running' | 'exited';
  exitCode: number | null;
  oomKilled: boolean;
  logs: string;
  health: TestHealth | null;
  durationMs: number;
}

export interface DockerTestRunner {
  build(options: TestBuildOptions): Promise<TestBuildOutcome>;
  run(options: TestRunOptions): Promise<TestRunOutcome>;
  /** Removes everything the run created: containers, its network and its image. */
  cleanup(runId: string): Promise<void>;
  /** Removes test resources whose run is not active any more. Returns how many were removed. */
  reconcile(activeRunIds: ReadonlySet<string>): Promise<number>;
}

export const TEST_LABEL = 'openfix.test';
export const TEST_RUN_LABEL = 'openfix.run';

export function testNames(runId: string): {
  image: string;
  network: string;
  app: string;
  probe: string;
} {
  const short = runId.replace(/-/g, '').slice(0, 12);
  return {
    image: `openfix-test/${short}:latest`,
    network: `openfix-test-${short}`,
    app: `openfix-test-${short}-app`,
    probe: `openfix-test-${short}-probe`,
  };
}

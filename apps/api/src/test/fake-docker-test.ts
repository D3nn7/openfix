import { extract } from 'tar-stream';
import type {
  DockerTestRunner,
  RegistryAuth,
  TestBuildOptions,
  TestBuildOutcome,
  TestRunOptions,
  TestRunOutcome,
} from '../modules/sandbox/docker-test';

export interface RecordedBuild {
  runId: string;
  dockerfile: string;
  buildArgs: Record<string, string>;
  target: string | undefined;
  files: string[];
  registryAuth: RegistryAuth | undefined;
}

/** Records what the tools hand to the Docker test runner; the answers are set by the test. */
export class FakeDockerTestRunner implements DockerTestRunner {
  readonly builds: RecordedBuild[] = [];
  readonly runs: TestRunOptions[] = [];
  readonly cleaned: string[] = [];
  readonly reconciled: Array<ReadonlySet<string>> = [];
  built = false;

  buildOutcome: TestBuildOutcome = {
    ok: true,
    timedOut: false,
    log: 'Step 1/2 : FROM node:22-slim\nSuccessfully built 0123456789ab\n',
    durationMs: 4200,
  };
  runOutcome: TestRunOutcome = {
    imageMissing: false,
    state: 'running',
    exitCode: null,
    oomKilled: false,
    logs: 'listening on 3000\n',
    health: { path: '/health', attempts: 1, ok: true, status: 200, error: null },
    durationMs: 6000,
  };

  async build(options: TestBuildOptions): Promise<TestBuildOutcome> {
    const files: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const parser = extract();
      parser.on('entry', (header, stream, next) => {
        if (header.type === 'file') files.push(header.name.replace(/^\.\//, ''));
        stream.on('end', next);
        stream.resume();
      });
      parser.on('finish', resolve);
      parser.on('error', reject);
      options.context.on('error', reject);
      options.context.pipe(parser);
    });
    this.builds.push({
      runId: options.runId,
      dockerfile: options.dockerfile,
      buildArgs: options.buildArgs,
      target: options.target,
      files: files.sort(),
      registryAuth: options.registryAuth,
    });
    this.built = this.buildOutcome.ok;
    return this.buildOutcome;
  }

  async run(options: TestRunOptions): Promise<TestRunOutcome> {
    this.runs.push(options);
    if (!this.built) return { ...this.runOutcome, imageMissing: true };
    return this.runOutcome;
  }

  async cleanup(runId: string): Promise<void> {
    this.cleaned.push(runId);
  }

  async reconcile(activeRunIds: ReadonlySet<string>): Promise<number> {
    this.reconciled.push(activeRunIds);
    return 0;
  }
}

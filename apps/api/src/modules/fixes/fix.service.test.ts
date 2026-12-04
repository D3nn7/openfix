import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FIX } from '@openfix/shared';
import { resources } from '../../platform/db/schema';
import { createTestApp, type TestApp } from '../../test/app';
import { FIXTURE_REPO, seedVulnerability } from '../../test/fixtures';
import { FakeDockerTestRunner } from '../../test/fake-docker-test';
import { LocalSandboxRuntime } from '../../test/local-runtime';
import type { LlmClient, LlmRequest, LlmResponse } from '../llm/types';
import { CliGitClient } from './git.client';
import { FIX_JOB } from './fix.service';

const REPO = FIXTURE_REPO;
const usage = { inputTokens: 10, outputTokens: 5 };

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '', HOME: os.tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();

/** One script serves both agents; the order of requests is coordinator, worker steps, coordinator. */
class ScriptedLlm implements LlmClient {
  readonly requests: LlmRequest[] = [];
  /** Runs before the response with this index is returned, e.g. to let the operator write. */
  readonly before = new Map<number, () => Promise<void>>();
  constructor(private readonly script: Array<Partial<LlmResponse>>) {}
  async complete(request: LlmRequest): Promise<LlmResponse> {
    const index = this.requests.length;
    this.requests.push({ ...request, messages: structuredClone(request.messages) });
    await this.before.get(index)?.();
    const next = this.script[index];
    if (!next) throw new Error('script exhausted');
    return { text: '', toolCalls: [], stopReason: 'tool_use', usage, ...next };
  }
}

const toolStep = (
  id: string,
  name: string,
  input: Record<string, unknown>,
  text = '',
): Partial<LlmResponse> => ({ text, toolCalls: [{ id, name, input }] });

const delegateStep = (task = 'Bump lodash to 4.17.21 in package.json'): Partial<LlmResponse> =>
  toolStep('d1', 'delegate', { task }, 'I will hand this to the worker.');
const writeStep = (file: string, content: string): Partial<LlmResponse> =>
  toolStep('w1', 'write_file', { path: file, content }, 'Fixing it');
const reportStep = (summary = 'Edited the file'): Partial<LlmResponse> =>
  toolStep('r1', 'report', { success: true, summary });
const finishStep = (summary: string, success = true): Partial<LlmResponse> =>
  toolStep('f1', 'finish', { success, summary });
const replyStep = (text: string): Partial<LlmResponse> => ({ text, stopReason: 'end' });

const crewFix = (summary = 'Bumped the vulnerable package'): Array<Partial<LlmResponse>> => [
  delegateStep(),
  writeStep('package.json', '{"dependencies":{"lodash":"4.17.21"}}\n'),
  reportStep(),
  finishStep(summary),
];

describe('fix pipeline', () => {
  let root: string;
  let remote: string;
  let ctx: TestApp;
  let runtime: LocalSandboxRuntime;
  let docker: FakeDockerTestRunner;
  let findingId: string;
  let resourceId: string;
  let llm: ScriptedLlm;
  let prRequests: Array<{ head: string; base: string; title: string }>;
  let prBodies: string[];
  let notifications: string[];
  let clockOffsetMs = 0;

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'openfix-fix-'));
    remote = path.join(root, 'remote.git');
    const seed = path.join(root, 'seed');
    git(root, 'init', '-q', '--bare', '-b', 'main', remote);
    git(root, 'init', '-q', '-b', 'main', seed);
    await writeFile(path.join(seed, 'package.json'), '{"dependencies":{"lodash":"4.17.0"}}\n');
    git(seed, 'add', '.');
    git(seed, 'commit', '-q', '-m', 'initial');
    git(seed, 'push', '-q', remote, 'main');
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  beforeEach(async () => {
    runtime = new LocalSandboxRuntime();
    docker = new FakeDockerTestRunner();
    notifications = [];
    prRequests = [];
    prBodies = [];
    clockOffsetMs = 0;
    ctx = await createTestApp({
      env: { DATA_DIR: path.join(root, `data-${crypto.randomUUID()}`) },
      deps: {
        runtime,
        dockerTest: docker,
        git: new CliGitClient(['file:']),
        clock: () => new Date(Date.now() + clockOffsetMs),
      },
    });
    await ctx.login();
    const { container } = ctx;

    vi.spyOn(container.github, 'accessibleRepos').mockResolvedValue(new Set([REPO]));
    vi.spyOn(container.github, 'tokenForRepo').mockResolvedValue({
      token: 'ghs_secret',
      installationId: 1,
    } as never);
    vi.spyOn(container.github, 'repoInfo').mockResolvedValue({ defaultBranch: 'main' });
    vi.spyOn(container.github, 'cloneUrl').mockReturnValue(`file://${remote}`);
    vi.spyOn(container.github, 'openPullRequest').mockImplementation(async (_repo, input) => {
      prRequests.push({ head: input.head, base: input.base, title: input.title });
      prBodies.push(input.body);
      return { url: 'https://github.com/acme/shop/pull/7', number: 7, created: true };
    });
    vi.spyOn(container.github, 'comment').mockResolvedValue(undefined);
    vi.spyOn(container.notifications, 'emit').mockImplementation(async (payload) => {
      notifications.push(payload.event);
    });

    await container.settings.setLlm({
      provider: 'openai',
      baseUrl: 'https://llm.example/v1',
      model: 'test-model',
      maxTokens: 1000,
      temperature: 0,
      apiKey: 'sk-test',
    });
    llm = new ScriptedLlm(crewFix());
    vi.spyOn(container.llm, 'resolve').mockImplementation(async () => ({
      client: llm,
      config: {
        provider: 'openai',
        baseUrl: 'https://llm.example/v1',
        model: 'test-model',
        maxTokens: 1000,
        temperature: 0,
        apiKey: 'sk-test',
      },
    }));

    ({ findingId, resourceId } = await seedVulnerability(ctx));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await runtime.dispose();
    await ctx.close();
  });

  const runJobs = async (): Promise<void> => {
    for (let guard = 0; guard < 5; guard += 1) {
      const job = await ctx.container.queue.claim([FIX_JOB]);
      if (!job) return;
      await ctx.container.fixes.execute(job.payload as never);
      await ctx.container.queue.complete(job.id);
    }
  };

  it('fixes a finding in a sandbox and opens a pull request', async () => {
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    expect(run.status).toBe('queued');
    await runJobs();

    const done = await ctx.container.fixes.get(run.id);
    expect(done.status).toBe('completed');
    expect(done.prUrl).toBe('https://github.com/acme/shop/pull/7');
    expect(done.summary).toBe('Bumped the vulnerable package');
    expect(prRequests).toEqual([
      { head: done.workBranch, base: 'main', title: expect.stringContaining('lodash') },
    ]);
    expect(git(remote, 'show', `${done.workBranch}:package.json`)).toContain('4.17.21');
    expect(git(remote, 'log', '-1', '--format=%an', done.workBranch)).toBe('OpenFix');
    expect(notifications).toEqual(['fix.started', 'fix.pr_created']);

    const events = await ctx.container.fixes.events(run.id, 0);
    const types = events.map((event) => event.event.type);
    expect(types).toContain('tool_call');
    expect(types).toContain('usage');
    expect(JSON.stringify(events)).not.toContain('ghs_secret');
    expect(llm.requests[0]?.system).toContain('OpenFix');
    expect(runtime.created[0]?.labels['openfix.managed']).toBe('true');
  });

  it('splits the work: the coordinator delegates, the worker edits and reports', async () => {
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();

    const [coordinatorStart, workerStart, , coordinatorEnd] = llm.requests;
    const toolNames = (request?: LlmRequest): string[] =>
      request?.tools.map((tool) => tool.name) ?? [];
    expect(coordinatorStart?.system).toContain('Your role: coordinator');
    expect(toolNames(coordinatorStart)).toContain('delegate');
    expect(toolNames(coordinatorStart)).not.toContain('bash');
    expect(workerStart?.system).toContain('Your role: worker');
    expect(toolNames(workerStart)).toContain('write_file');
    expect(toolNames(workerStart)).not.toContain('delegate');

    // The worker only sees the delegated task, never the task prompt with the findings.
    expect(workerStart?.messages).toHaveLength(1);
    expect(workerStart?.messages[0]).toMatchObject({
      role: 'user',
      text: 'Bump lodash to 4.17.21 in package.json',
    });
    // The coordinator sees the worker's report as the result of its delegate call.
    const report = coordinatorEnd?.messages.at(-1);
    expect(report?.role === 'tool' && report.content).toContain('Worker report (success)');
    expect(
      coordinatorEnd?.messages.some((m) => m.role === 'tool' && m.content.includes('Edited')),
    ).toBe(true);

    const events = (await ctx.container.fixes.events(run.id, 0)).map((record) => record.event);
    const byAgent = (agent: 'coordinator' | 'worker', type: string) =>
      events.filter((event) => event.type === type && 'agent' in event && event.agent === agent);
    expect(byAgent('worker', 'tool_call').map((event) => 'name' in event && event.name)).toEqual([
      'write_file',
      'report',
    ]);
    expect(byAgent('coordinator', 'tool_call').map((e) => 'name' in e && e.name)).toEqual([
      'delegate',
      'finish',
    ]);
    expect(events).toContainEqual({
      type: 'user',
      text: 'Bump lodash to 4.17.21 in package.json',
      author: 'coordinator',
      agent: 'worker',
    });
  });

  it('gives the crew the workflow skills and the deployment context and reports readiness in the PR', async () => {
    await ctx.container.settings.setFix({ ...DEFAULT_FIX, dockerTesting: false });
    vi.spyOn(ctx.container.sources, 'describe').mockResolvedValue({
      platform: 'Coolify',
      application: 'shop',
      facts: [{ label: 'Build pack', value: 'dockerfile' }],
      environmentVariables: [{ name: 'DATABASE_URL', buildTime: false }],
      lastDeployment: { status: 'failed', commit: 'abc1234', at: null },
      notes: [],
    });
    llm = new ScriptedLlm([
      delegateStep(),
      writeStep('package.json', '{"dependencies":{"lodash":"4.17.21"}}\n'),
      reportStep(),
      toolStep('f1', 'finish', {
        success: true,
        summary: 'Bumped lodash',
        readiness: [
          { check: 'Runs as non-root user', status: 'pass', note: 'USER node' },
          { check: 'Has .dockerignore', status: 'recommended', note: 'Add one' },
        ],
      }),
    ]);
    vi.spyOn(ctx.container.llm, 'resolve').mockImplementation(async () => ({
      client: llm,
      config: {
        provider: 'openai',
        baseUrl: 'https://llm.example/v1',
        model: 'test-model',
        maxTokens: 1000,
        temperature: 0,
        apiKey: 'sk-test',
      },
    }));

    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    expect((await ctx.container.fixes.get(run.id)).status).toBe('completed');

    const [coordinatorStart, workerStart] = llm.requests;
    for (const request of [coordinatorStart, workerStart]) {
      expect(request?.system).toContain('- openfix-fix-workflow:');
      expect(request?.system).toContain('- openfix-production-readiness:');
      expect(request?.system).not.toContain('openfix-docker-verification');
      expect(request?.tools.map((tool) => tool.name)).toContain('read_skill');
    }
    expect(coordinatorStart?.system).toContain(
      'Work in the phases of the skill openfix-fix-workflow',
    );
    const task = coordinatorStart?.messages[0];
    expect(task?.role === 'user' && task.text).toContain('/openfix/context/deployment.md');

    const name = runtime.created[0]?.name as string;
    const context = await runtime.readFile(name, '/openfix/context/deployment.md', 10_000);
    expect(context?.toString('utf8')).toContain('- `DATABASE_URL`');

    expect(prBodies[0]).toContain('## Production readiness');
    expect(prBodies[0]).toContain('| Runs as non-root user | Pass | USER node |');
    expect(prBodies[0]).toContain('- **Has .dockerignore**: Add one');
    const events = (await ctx.container.fixes.events(run.id, 0)).map((record) => record.event);
    expect(events.some((event) => event.type === 'readiness')).toBe(true);
  });

  it('continues without deployment context when the source cannot provide it', async () => {
    vi.spyOn(ctx.container.sources, 'describe').mockRejectedValue(new Error('Coolify is down'));
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    expect((await ctx.container.fixes.get(run.id)).status).toBe('completed');
    const events = (await ctx.container.fixes.events(run.id, 0)).map((record) => record.event);
    expect(events).toContainEqual({
      type: 'note',
      text: 'Deployment context unavailable: Coolify is down',
    });
    const task = llm.requests[0]?.messages[0];
    expect(task?.role === 'user' && task.text).not.toContain('/openfix/context/deployment.md');
  });

  it('lets the worker test images with Docker, only when the setting is on', async () => {
    const workerTools = (): string[] =>
      llm.requests
        .find((request) => request.system.includes('Your role: worker'))
        ?.tools.map((tool) => tool.name) ?? [];
    const coordinatorTools = (): string[] => llm.requests[0]?.tools.map((tool) => tool.name) ?? [];

    const first = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    expect(workerTools()).toEqual(expect.arrayContaining(['docker_build', 'docker_run']));
    expect(coordinatorTools()).not.toContain('docker_build');
    expect(llm.requests[0]?.system).toContain('- openfix-docker-verification:');
    expect((await ctx.container.fixes.get(first.id)).status).toBe('completed');

    await ctx.container.fixes.cancel(first.id);
    await ctx.container.settings.setFix({ ...DEFAULT_FIX, dockerTesting: false });
    llm = new ScriptedLlm(crewFix());
    vi.spyOn(ctx.container.llm, 'resolve').mockImplementation(async () => ({
      client: llm,
      config: {
        provider: 'openai',
        baseUrl: 'https://llm.example/v1',
        model: 'test-model',
        maxTokens: 1000,
        temperature: 0,
        apiKey: 'sk-test',
      },
    }));
    await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    expect(workerTools()).not.toContain('docker_build');
    expect(llm.requests[0]?.system).not.toContain('openfix-docker-verification');
  });

  it('waits for the operator when the coordinator asks, notifies once and resumes on reply', async () => {
    llm = new ScriptedLlm([replyStep('Do you want me to pin lodash or use a caret range?')]);
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();

    const waiting = await ctx.container.fixes.get(run.id);
    expect(waiting.status).toBe('waiting');
    expect(waiting.finishedAt).toBeNull();
    expect(waiting.sandbox.state).toBe('active');
    expect(waiting.sandbox.expiresAt).not.toBeNull();
    expect(notifications).toEqual(['fix.started', 'fix.needs_input']);
    await expect(ctx.container.fixes.start({ findingIds: [findingId] }, 'manual')).rejects.toThrow(
      /already in progress/,
    );

    llm = new ScriptedLlm([
      delegateStep('Pin lodash to 4.17.21'),
      writeStep('package.json', '{"dependencies":{"lodash":"4.17.21"}}\n'),
      reportStep(),
      finishStep('Pinned lodash'),
    ]);
    await ctx.container.fixes.postMessage(run.id, 'Pin it, please', 'me@example.com');
    expect((await ctx.container.fixes.get(run.id)).status).toBe('queued');
    await runJobs();

    expect(llm.requests[0]?.messages.at(-1)).toMatchObject({
      role: 'user',
      text: 'Pin it, please',
    });
    const done = await ctx.container.fixes.get(run.id);
    expect(done.status).toBe('completed');
    expect(notifications).toEqual(['fix.started', 'fix.needs_input', 'fix.pr_created']);
  });

  it('keeps a completed run as PR open until GitHub reports the outcome', async () => {
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    expect((await ctx.container.fixes.get(run.id)).status).toBe('completed');

    const state = vi.spyOn(ctx.container.github, 'pullRequestState');
    state.mockResolvedValue('open');
    expect(await ctx.container.fixes.syncPullRequests()).toBe(0);
    expect((await ctx.container.fixes.get(run.id)).status).toBe('completed');

    state.mockRejectedValue(new Error('GitHub is down'));
    expect(await ctx.container.fixes.syncPullRequests()).toBe(0);
    expect((await ctx.container.fixes.get(run.id)).status).toBe('completed');

    state.mockResolvedValue('merged');
    expect(await ctx.container.fixes.syncPullRequests()).toBe(1);
    expect(state).toHaveBeenLastCalledWith(REPO, 7);
    expect((await ctx.container.fixes.get(run.id)).status).toBe('merged');
    expect(await ctx.container.fixes.syncPullRequests()).toBe(0);
    await expect(
      ctx.container.fixes.postMessage(run.id, 'one more thing', 'me@example.com'),
    ).rejects.toThrow(/closed/);
  });

  it('marks a run as closed when its pull request was closed without a merge', async () => {
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    vi.spyOn(ctx.container.github, 'pullRequestState').mockResolvedValue('closed');
    expect(await ctx.container.fixes.syncPullRequests()).toBe(1);
    expect((await ctx.container.fixes.get(run.id)).status).toBe('closed');
  });

  it('cancels a waiting run when its sandbox expires so the application is free again', async () => {
    llm = new ScriptedLlm([replyStep('Pin or caret?')]);
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    expect((await ctx.container.fixes.get(run.id)).status).toBe('waiting');
    expect(await ctx.container.fixes.expireSandboxes()).toBe(0);

    clockOffsetMs = 25 * 3600 * 1000;
    expect(await ctx.container.fixes.expireSandboxes()).toBe(1);
    const expired = await ctx.container.fixes.get(run.id);
    expect(expired.status).toBe('cancelled');
    expect(expired.finishedAt).not.toBeNull();
    llm = new ScriptedLlm(crewFix());
    await expect(
      ctx.container.fixes.start({ findingIds: [findingId] }, 'manual'),
    ).resolves.toMatchObject({ status: 'queued' });
  });

  it('answers a question about a finished run without touching its status', async () => {
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    expect((await ctx.container.fixes.get(run.id)).status).toBe('completed');

    llm = new ScriptedLlm([replyStep('I bumped lodash from 4.17.0 to 4.17.21.')]);
    await ctx.container.fixes.postMessage(run.id, 'What did you change?', 'me@example.com');
    await runJobs();

    const after = await ctx.container.fixes.get(run.id);
    expect(after.status).toBe('completed');
    expect(after.prUrl).toBe('https://github.com/acme/shop/pull/7');
    expect(notifications).toEqual(['fix.started', 'fix.pr_created']);
    expect(prRequests).toHaveLength(1);
    const events = (await ctx.container.fixes.events(run.id, 0)).map((record) => record.event);
    expect(events.at(-2)).toMatchObject({
      type: 'assistant',
      text: expect.stringContaining('4.17.21'),
    });
  });

  it('pauses the worker when the operator writes and lets the coordinator answer first', async () => {
    llm = new ScriptedLlm([
      delegateStep(),
      writeStep('package.json', '{"dependencies":{"lodash":"4.17.21"}}\n'),
      replyStep('Understood, I will keep 4.17.20 in mind.'),
    ]);
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    // The operator writes while the worker is still busy with its first step.
    llm.before.set(1, async () => {
      await ctx.container.fixes.postMessage(run.id, 'Use 4.17.20 instead', 'me@example.com');
    });
    await runJobs();

    const [, , coordinatorAgain] = llm.requests;
    expect(llm.requests).toHaveLength(3);
    const messages = coordinatorAgain?.messages ?? [];
    expect(messages.some((m) => m.role === 'user' && m.text === 'Use 4.17.20 instead')).toBe(true);
    expect(messages.some((m) => m.role === 'tool' && m.content.includes('worker was paused'))).toBe(
      true,
    );
    const paused = await ctx.container.fixes.get(run.id);
    expect(paused.status).toBe('waiting');
  });

  it('waits for approval when pull requests are disabled and publishes after approve', async () => {
    await ctx.container.settings.setFix({
      ...(await ctx.container.settings.getFix()),
      createPr: false,
    });
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();

    const waiting = await ctx.container.fixes.get(run.id);
    expect(waiting.status).toBe('awaiting_approval');
    expect(prRequests).toHaveLength(0);
    const diff = await ctx.container.fixes.diff(run.id);
    expect(diff.patch).toContain('4.17.21');
    expect(diff.files.map((file) => file.path)).toEqual(['package.json']);
    expect(notifications).toEqual(['fix.started', 'fix.awaiting_approval']);

    await ctx.container.fixes.approve(run.id);
    await runJobs();
    const done = await ctx.container.fixes.get(run.id);
    expect(done.status).toBe('completed');
    expect(prRequests).toHaveLength(1);
  });

  it('lets the user chat with a finished run and resumes the agent', async () => {
    await ctx.container.settings.setFix({
      ...(await ctx.container.settings.getFix()),
      createPr: false,
    });
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();

    llm = new ScriptedLlm([
      delegateStep('Add a NOTES.md with the follow-up'),
      writeStep('NOTES.md', 'follow-up\n'),
      reportStep('Added NOTES.md'),
      finishStep('Added notes'),
    ]);
    await ctx.container.fixes.postMessage(run.id, 'please add a NOTES.md', 'me@example.com');
    expect((await ctx.container.fixes.get(run.id)).status).toBe('queued');
    await runJobs();

    const resumed = await ctx.container.fixes.get(run.id);
    expect(resumed.status).toBe('awaiting_approval');
    expect(
      llm.requests[0]?.messages.some((m) => m.role === 'user' && m.text.includes('NOTES.md')),
    ).toBe(true);
    const diff = await ctx.container.fixes.diff(run.id);
    expect(diff.files.map((file) => file.path).sort()).toEqual(['NOTES.md', 'package.json']);
    const file = await ctx.container.fixes.readFile(run.id, 'NOTES.md');
    expect(file.content).toBe('follow-up\n');
    const listing = await ctx.container.fixes.listFiles(run.id, '/workspace');
    expect(listing.map((entry) => entry.name)).toContain('NOTES.md');
  });

  it('fails the run when the agent reports it cannot fix the issue', async () => {
    llm = new ScriptedLlm([finishStep('No safe upgrade', false)]);
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    const failed = await ctx.container.fixes.get(run.id);
    expect(failed.status).toBe('failed');
    expect(failed.error).toBe('No safe upgrade');
    expect(notifications).toEqual(['fix.started', 'fix.failed']);
  });

  it('fails when the agent claims success without changing anything', async () => {
    llm = new ScriptedLlm([finishStep('Nothing to do')]);
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    const failed = await ctx.container.fixes.get(run.id);
    expect(failed.status).toBe('failed');
    expect(failed.error).toContain('no changes');
    expect(prRequests).toHaveLength(0);
  });

  it('refuses excluded, unlinked and already running targets', async () => {
    await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await expect(ctx.container.fixes.start({ findingIds: [findingId] }, 'manual')).rejects.toThrow(
      /already in progress/,
    );

    await ctx.handle.db
      .update(resources)
      .set({ excluded: true })
      .where(eq(resources.id, resourceId));
    await expect(ctx.container.fixes.start({ findingIds: [findingId] }, 'manual')).rejects.toThrow(
      /Excluded/,
    );
  });

  it('cancels a queued run and removes nothing it never created', async () => {
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    const cancelled = await ctx.container.fixes.cancel(run.id);
    expect(cancelled.status).toBe('cancelled');
    await runJobs();
    expect((await ctx.container.fixes.get(run.id)).status).toBe('cancelled');
    expect(runtime.created).toHaveLength(0);
  });

  it('expires sandboxes after their TTL and reconciles orphans', async () => {
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    const finished = await ctx.container.runs.get(run.id);
    expect(finished.sandboxState).toBe('active');
    const sandbox = finished.sandboxName ?? '';

    await runtime.create({
      name: 'openfix-orphan',
      image: 'x',
      network: 'x',
      memoryMb: 1,
      cpus: 1,
      labels: { 'openfix.managed': 'true' },
    });
    expect(await ctx.container.fixes.reconcileOrphans()).toBe(1);
    expect(docker.reconciled.at(-1)).toEqual(new Set([run.id]));
    expect(await runtime.state(sandbox)).toBe('running');
    expect(await ctx.container.fixes.expireSandboxes()).toBe(0);
    expect(docker.cleaned).toEqual([]);

    clockOffsetMs = 2 * 3600 * 1000;
    expect(await ctx.container.fixes.expireSandboxes()).toBe(1);
    expect(docker.cleaned).toEqual([run.id]);
    expect((await ctx.container.runs.get(run.id)).sandboxState).toBe('destroyed');
    expect(await runtime.state(sandbox)).toBe('missing');
    await expect(
      ctx.container.fixes.postMessage(run.id, 'one more thing', 'me@example.com'),
    ).rejects.toThrow(/no longer exists/);
  });
});

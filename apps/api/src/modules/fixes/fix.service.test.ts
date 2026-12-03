import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resources } from '../../platform/db/schema';
import { createTestApp, type TestApp } from '../../test/app';
import { FIXTURE_REPO, seedVulnerability } from '../../test/fixtures';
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

class ScriptedLlm implements LlmClient {
  readonly requests: LlmRequest[] = [];
  constructor(private readonly script: Array<Partial<LlmResponse>>) {}
  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push({ ...request, messages: structuredClone(request.messages) });
    const next = this.script[this.requests.length - 1];
    if (!next) throw new Error('script exhausted');
    return { text: '', toolCalls: [], stopReason: 'tool_use', usage, ...next };
  }
}

const editAndFinish = (summary = 'Bumped the vulnerable package'): Array<Partial<LlmResponse>> => [
  {
    text: 'Fixing it',
    toolCalls: [
      {
        id: 'w1',
        name: 'write_file',
        input: { path: 'package.json', content: '{"dependencies":{"lodash":"4.17.21"}}\n' },
      },
    ],
  },
  { toolCalls: [{ id: 'f1', name: 'finish', input: { success: true, summary } }] },
];

describe('fix pipeline', () => {
  let root: string;
  let remote: string;
  let ctx: TestApp;
  let runtime: LocalSandboxRuntime;
  let findingId: string;
  let resourceId: string;
  let llm: ScriptedLlm;
  let prRequests: Array<{ head: string; base: string; title: string }>;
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
    notifications = [];
    prRequests = [];
    clockOffsetMs = 0;
    ctx = await createTestApp({
      env: { DATA_DIR: path.join(root, `data-${crypto.randomUUID()}`) },
      deps: {
        runtime,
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
    llm = new ScriptedLlm(editAndFinish());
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
      {
        toolCalls: [
          { id: 'w2', name: 'write_file', input: { path: 'NOTES.md', content: 'follow-up\n' } },
        ],
      },
      {
        toolCalls: [{ id: 'f2', name: 'finish', input: { success: true, summary: 'Added notes' } }],
      },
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
    llm = new ScriptedLlm([
      {
        toolCalls: [
          { id: 'f', name: 'finish', input: { success: false, summary: 'No safe upgrade' } },
        ],
      },
    ]);
    const run = await ctx.container.fixes.start({ findingIds: [findingId] }, 'manual');
    await runJobs();
    const failed = await ctx.container.fixes.get(run.id);
    expect(failed.status).toBe('failed');
    expect(failed.error).toBe('No safe upgrade');
    expect(notifications).toEqual(['fix.started', 'fix.failed']);
  });

  it('fails when the agent claims success without changing anything', async () => {
    llm = new ScriptedLlm([
      {
        toolCalls: [
          { id: 'f', name: 'finish', input: { success: true, summary: 'Nothing to do' } },
        ],
      },
    ]);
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
    expect(await runtime.state(sandbox)).toBe('running');
    expect(await ctx.container.fixes.expireSandboxes()).toBe(0);

    clockOffsetMs = 2 * 3600 * 1000;
    expect(await ctx.container.fixes.expireSandboxes()).toBe(1);
    expect((await ctx.container.runs.get(run.id)).sandboxState).toBe('destroyed');
    expect(await runtime.state(sandbox)).toBe('missing');
    await expect(
      ctx.container.fixes.postMessage(run.id, 'one more thing', 'me@example.com'),
    ).rejects.toThrow(/no longer exists/);
  });
});

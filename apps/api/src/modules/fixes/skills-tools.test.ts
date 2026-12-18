import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalSandboxRuntime } from '../../test/local-runtime';
import { FixedSkillReader } from '../skills/skills.service';
import { latestReadiness } from './fix.service';
import { buildPullRequestBody, buildReadinessSections } from './prompts';
import { createCoordinatorTools, createWorkerTools, type ToolExecutor } from './tools';

const skills = new FixedSkillReader([
  {
    name: 'demo-skill',
    description: 'A demo.',
    origin: 'external',
    body: 'Step one.',
    files: { 'references/more.md': 'More detail.' },
  },
]);

describe('read_skill and finish readiness', () => {
  const runtime = new LocalSandboxRuntime();
  let worker: ToolExecutor;
  let coordinator: ToolExecutor;
  let counter = 0;
  const name = (): string => `skills-${counter}`;

  beforeEach(async () => {
    await runtime.create({
      name: name(),
      image: 'local',
      network: 'local',
      memoryMb: 128,
      cpus: 1,
      labels: {},
    });
    worker = createWorkerTools({
      runtime,
      sandbox: name(),
      commandTimeoutSeconds: 5,
      skills,
    });
    coordinator = createCoordinatorTools({
      runtime,
      sandbox: name(),
      baseSha: 'HEAD',
      skills,
      delegate: async () => ({ output: 'ok', isError: false }),
    });
  });

  afterEach(async () => {
    await runtime.remove(name());
    counter += 1;
  });

  it('offers read_skill to both agents only when skills are available', () => {
    expect(worker.definitions().map((tool) => tool.name)).toContain('read_skill');
    expect(coordinator.definitions().map((tool) => tool.name)).toContain('read_skill');
    const bare = createWorkerTools({ runtime, sandbox: name(), commandTimeoutSeconds: 5 });
    expect(bare.definitions().map((tool) => tool.name)).not.toContain('read_skill');
  });

  it('loads a skill body, its extra files and explains unknown names', async () => {
    const body = await worker.execute({
      id: '1',
      name: 'read_skill',
      input: { name: 'demo-skill' },
    });
    expect(body.isError).toBe(false);
    expect(body.output).toContain('Step one.');
    expect(body.output).toContain('references/more.md');

    const file = await coordinator.execute({
      id: '2',
      name: 'read_skill',
      input: { name: 'demo-skill', file: 'references/more.md' },
    });
    expect(file.output).toBe('More detail.');

    const missingFile = await worker.execute({
      id: '3',
      name: 'read_skill',
      input: { name: 'demo-skill', file: 'nope.md' },
    });
    expect(missingFile.isError).toBe(true);

    const unknown = await worker.execute({ id: '4', name: 'read_skill', input: { name: 'x' } });
    expect(unknown.isError).toBe(true);
    expect(unknown.output).toContain('demo-skill');
  });

  it('passes the readiness report through finish and rejects invalid entries', async () => {
    const ok = await coordinator.execute({
      id: '5',
      name: 'finish',
      input: {
        success: true,
        summary: 'done',
        readiness: [{ check: 'Non-root user', status: 'pass', note: 'USER node' }],
      },
    });
    expect(ok.finish?.readiness).toEqual([
      { check: 'Non-root user', status: 'pass', note: 'USER node' },
    ]);

    const bad = await coordinator.execute({
      id: '6',
      name: 'finish',
      input: { success: true, summary: 'done', readiness: [{ check: 'x', status: 'great' }] },
    });
    expect(bad.isError).toBe(true);
  });
});

describe('readiness in the pull request', () => {
  const items = [
    { check: 'Pinned base image', status: 'pass' as const, note: 'node:22.11-slim' },
    { check: 'Health | check', status: 'fail' as const, note: 'curl\nmissing' },
    { check: 'Docker build', status: 'skipped' as const, note: 'Docker testing is off' },
    { check: 'No .dockerignore', status: 'recommended' as const, note: 'Add one' },
  ];

  it('splits checked items from recommendations and escapes table cells', () => {
    const sections = buildReadinessSections(items);
    expect(sections).toHaveLength(2);
    expect(sections[0]).toContain('| Pinned base image | Pass | node:22.11-slim |');
    expect(sections[0]).toContain('| Health \\| check | Fail | curl missing |');
    expect(sections[0]).not.toContain('.dockerignore');
    expect(sections[1]).toContain('## Recommendations');
    expect(sections[1]).toContain('- **No .dockerignore**: Add one');
  });

  it('adds nothing without a report', () => {
    expect(buildReadinessSections([])).toEqual([]);
    const body = buildPullRequestBody({
      summary: 's',
      findings: [{ severity: 'high', title: 't' }],
      runUrl: 'http://x/runs/1',
    });
    expect(body).not.toContain('Production readiness');
    const withReport = buildPullRequestBody({
      summary: 's',
      findings: [],
      runUrl: 'http://x/runs/1',
      readiness: items,
    });
    expect(withReport).toContain('## Production readiness');
    expect(withReport.indexOf('## Recommendations')).toBeLessThan(
      withReport.lastIndexOf('\n---\n'),
    );
  });

  it('takes the latest readiness event of a run', () => {
    expect(latestReadiness([])).toEqual([]);
    expect(
      latestReadiness([
        { type: 'readiness', items: [{ check: 'old', status: 'pass', note: '' }] },
        { type: 'note', text: 'x' },
        { type: 'readiness', items: [{ check: 'new', status: 'fail', note: '' }] },
      ]),
    ).toEqual([{ check: 'new', status: 'fail', note: '' }]);
  });
});

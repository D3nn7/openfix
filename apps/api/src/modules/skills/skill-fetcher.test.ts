import { describe, expect, it } from 'vitest';
import { createFakeFetch } from '../../test/fake-fetch';
import { GithubSkillFetcher } from './skill-fetcher';

const COMMIT = 'a'.repeat(40);
const BLOB = 'b'.repeat(40);

const make = (routes: Record<string, unknown>) => {
  const fake = createFakeFetch(routes);
  return { fake, fetcher: new GithubSkillFetcher('https://api.github.test', fake.fetch) };
};

describe('GithubSkillFetcher', () => {
  it('resolves the default branch, its newest commit and the license', async () => {
    const { fake, fetcher } = make({
      'GET /repos/acme/skills': { default_branch: 'trunk', license: { spdx_id: 'Apache-2.0' } },
      'GET /repos/acme/skills/commits': [{ sha: COMMIT }],
    });
    expect(await fetcher.head('acme/skills')).toEqual({
      ref: 'trunk',
      commitSha: COMMIT,
      license: 'Apache-2.0',
    });
    const commits = fake.requests.find((request) => request.url.includes('/commits'));
    expect(commits?.url).toContain('sha=trunk');
    expect(commits?.headers['user-agent']).toBe('openfix');
  });

  it('treats NOASSERTION as no license and keeps an explicit ref', async () => {
    const { fetcher } = make({
      'GET /repos/acme/skills': { default_branch: 'main', license: { spdx_id: 'NOASSERTION' } },
      'GET /repos/acme/skills/commits': [{ sha: COMMIT }],
    });
    expect(await fetcher.head('acme/skills', 'v2')).toMatchObject({ ref: 'v2', license: null });
  });

  it('reads the recursive tree and drops unknown entry types', async () => {
    const { fetcher } = make({
      [`GET /repos/acme/skills/git/trees/${COMMIT}`]: {
        sha: 'c'.repeat(40),
        truncated: true,
        tree: [
          { path: 'skills', mode: '040000', type: 'tree', sha: 'd'.repeat(40) },
          { path: 'skills/a/SKILL.md', mode: '100644', type: 'blob', sha: BLOB, size: 12 },
          { path: 'vendor', mode: '160000', type: 'commit', sha: 'e'.repeat(40) },
          { path: 'odd', mode: '000000', type: 'weird', sha: 'f'.repeat(40) },
        ],
      },
    });
    const tree = await fetcher.tree('acme/skills', COMMIT);
    expect(tree.rootSha).toBe('c'.repeat(40));
    expect(tree.truncated).toBe(true);
    expect(tree.entries.map((entry) => entry.type)).toEqual(['tree', 'blob', 'commit']);
  });

  it('decodes UTF-8 blobs and refuses binary ones', async () => {
    const { fetcher } = make({
      [`GET /repos/acme/skills/git/blobs/${BLOB}`]: {
        encoding: 'base64',
        content: Buffer.from('Grüße\n').toString('base64'),
      },
      [`GET /repos/acme/skills/git/blobs/${'9'.repeat(40)}`]: {
        encoding: 'base64',
        content: Buffer.from([0xff, 0xfe, 0x00]).toString('base64'),
      },
    });
    expect(await fetcher.blob('acme/skills', BLOB)).toBe('Grüße\n');
    await expect(fetcher.blob('acme/skills', '9'.repeat(40))).rejects.toThrow('UTF-8');
  });

  it('rejects anything that is not a commit hash before it reaches the URL', async () => {
    const { fake, fetcher } = make({});
    await expect(fetcher.tree('acme/skills', '../../x')).rejects.toThrow('Invalid commit hash');
    await expect(fetcher.blob('acme/skills', 'main')).rejects.toThrow('Invalid commit hash');
    expect(fake.requests).toHaveLength(0);
  });

  it('explains missing repositories and rate limits', async () => {
    const missing = make({
      'GET /repos/acme/nope': () => new Response('{}', { status: 404 }),
    });
    await expect(missing.fetcher.head('acme/nope')).rejects.toThrow('not found');
    const limited = make({
      'GET /repos/acme/skills': () => new Response('{}', { status: 403 }),
    });
    await expect(limited.fetcher.head('acme/skills')).rejects.toThrow('rate limit');
  });
});

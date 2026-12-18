import { describe, expect, it } from 'vitest';
import type { RepoTree, TreeEntry } from './skill-fetcher';
import { findSkillFolders, folderTreeSha, selectSkillFiles } from './skill-tree';

const blob = (path: string, size = 10, mode = '100644'): TreeEntry => ({
  path,
  type: 'blob',
  mode,
  sha: `sha-${path}`,
  size,
});
const tree = (entries: TreeEntry[]): RepoTree => ({ rootSha: 'root', entries, truncated: false });

describe('findSkillFolders', () => {
  it('finds every folder with a SKILL.md, also at the root and in plugin folders', () => {
    const folders = findSkillFolders([
      blob('SKILL.md'),
      blob('skills/a/SKILL.md'),
      blob('plugins/x/skills/b/SKILL.md'),
      blob('skills/a/notes.md'),
      blob('docs/skill.md'),
      blob('.github/skills/c/SKILL.md'),
      blob('node_modules/p/SKILL.md'),
      blob('linked/SKILL.md', 10, '120000'),
    ]);
    expect(folders).toEqual(['', 'skills/a', 'plugins/x/skills/b']);
  });
});

describe('folderTreeSha', () => {
  it('uses the tree entry of the folder and the root hash for the repository root', () => {
    const entries: TreeEntry[] = [
      blob('skills/a/SKILL.md'),
      { path: 'skills/a', type: 'tree', mode: '040000', sha: 'tree-a', size: 0 },
    ];
    expect(folderTreeSha(tree(entries), 'skills/a')).toBe('tree-a');
    expect(folderTreeSha(tree(entries), '')).toBe('root');
    expect(folderTreeSha(tree(entries), 'skills/missing')).toBeNull();
  });
});

describe('selectSkillFiles', () => {
  it('takes SKILL.md first and only text files without scripts, symlinks and nested skills', () => {
    const files = selectSkillFiles(
      tree([
        blob('skills/a/SKILL.md'),
        blob('skills/a/references/zeta.md'),
        blob('skills/a/references/alpha.yaml'),
        blob('skills/a/scripts/run.sh'),
        blob('skills/a/logo.png'),
        blob('skills/a/link.md', 5, '120000'),
        blob('skills/a/nested/SKILL.md'),
        blob('skills/a/nested/more.md'),
        blob('skills/b/SKILL.md'),
      ]),
      'skills/a',
    );
    expect(files.map((file) => file.path)).toEqual([
      'SKILL.md',
      'references/alpha.yaml',
      'references/zeta.md',
    ]);
  });

  it('fails clearly when the folder has no SKILL.md or is too large', () => {
    expect(() => selectSkillFiles(tree([blob('docs/a.md')]), 'docs')).toThrow('No SKILL.md');
    const many = [blob('s/SKILL.md'), ...Array.from({ length: 40 }, (_, i) => blob(`s/r${i}.md`))];
    expect(() => selectSkillFiles(tree(many), 's')).toThrow('too large');
    expect(() =>
      selectSkillFiles(tree([blob('s/SKILL.md', 300 * 1024), blob('s/big.md', 200 * 1024)]), 's'),
    ).toThrow('too large');
  });
});

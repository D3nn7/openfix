import { badRequest } from '../../platform/errors';
import type { RepoTree, TreeEntry } from './skill-fetcher';
import { MAX_SKILL_BYTES, MAX_SKILL_FILES } from './skill';

const SKILL_FILE = 'SKILL.md';
const TEXT_FILE = /\.(md|markdown|txt|ya?ml|json)$/i;
const SKIPPED_SEGMENT = /^(\.git|\.github|node_modules)$/;
const SYMLINK_MODE = '120000';

const parentOf = (path: string): string => {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
};

/** Folders that contain a SKILL.md, shortest paths first. */
export function findSkillFolders(entries: TreeEntry[]): string[] {
  const folders = entries
    .filter(
      (entry) =>
        entry.type === 'blob' &&
        entry.mode !== SYMLINK_MODE &&
        (entry.path === SKILL_FILE || entry.path.endsWith(`/${SKILL_FILE}`)),
    )
    .map((entry) => parentOf(entry.path))
    .filter((folder) => !folder.split('/').some((segment) => SKIPPED_SEGMENT.test(segment)));
  return [...new Set(folders)].sort((a, b) => a.length - b.length || a.localeCompare(b));
}

/** Tree hash of a folder: it changes exactly when something inside the folder changes. */
export function folderTreeSha(tree: RepoTree, folder: string): string | null {
  if (folder === '') return tree.rootSha;
  return tree.entries.find((entry) => entry.type === 'tree' && entry.path === folder)?.sha ?? null;
}

export interface SkillFile {
  /** Relative to the skill folder. */
  path: string;
  sha: string;
  size: number;
}

/**
 * The files of a skill folder the agents may read: text only, no scripts, no nested skills.
 * SKILL.md comes first; too many or too large files fail loudly instead of being cut off.
 */
export function selectSkillFiles(tree: RepoTree, folder: string): SkillFile[] {
  const prefix = folder === '' ? '' : `${folder}/`;
  const nested = findSkillFolders(tree.entries).filter(
    (other) => other !== folder && (folder === '' || other.startsWith(prefix)),
  );
  const files: SkillFile[] = [];
  for (const entry of tree.entries) {
    if (entry.type !== 'blob' || entry.mode === SYMLINK_MODE) continue;
    if (!entry.path.startsWith(prefix)) continue;
    const relative = entry.path.slice(prefix.length);
    if (relative.split('/').some((segment) => SKIPPED_SEGMENT.test(segment))) continue;
    if (nested.some((other) => entry.path.startsWith(`${other}/`))) continue;
    if (relative !== SKILL_FILE && !TEXT_FILE.test(relative)) continue;
    files.push({ path: relative, sha: entry.sha, size: entry.size });
  }
  const main = files.find((file) => file.path === SKILL_FILE);
  if (!main) throw badRequest(`No ${SKILL_FILE} in ${folder || 'the repository root'}`);
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (files.length > MAX_SKILL_FILES || total > MAX_SKILL_BYTES) {
    throw badRequest(
      `Skill folder is too large (${files.length} files, ${Math.ceil(total / 1024)} KB). Limit: ${MAX_SKILL_FILES} files, ${MAX_SKILL_BYTES / 1024} KB`,
    );
  }
  return [
    main,
    ...files.filter((file) => file !== main).sort((a, b) => a.path.localeCompare(b.path)),
  ];
}

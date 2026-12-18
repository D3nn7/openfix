export type DiffLineKind = 'add' | 'del' | 'ctx' | 'note';

export interface DiffLine {
  kind: DiffLineKind;
  /** The line without its `+`, `-` or space marker. */
  text: string;
  oldNo: number | null;
  newNo: number | null;
}

export interface DiffHunk {
  /** Text git prints after the `@@` range, usually the enclosing function. */
  context: string;
  lines: DiffLine[];
}

export type DiffFileStatus = 'added' | 'deleted' | 'renamed' | 'modified';

export interface DiffFile {
  path: string;
  oldPath: string | null;
  status: DiffFileStatus;
  binary: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/;

function stripPrefix(path: string): string {
  return path.replace(/^[ab]\//, '');
}

/** `diff --git a/x b/x` when no `---`/`+++` line names the file (renames, binary files). */
function pathsFromHeader(line: string): { oldPath: string; path: string } {
  const rest = line.slice('diff --git '.length);
  const half = Math.floor((rest.length - 1) / 2);
  if (rest.slice(0, half) === rest.slice(half + 1)) {
    return { oldPath: stripPrefix(rest.slice(0, half)), path: stripPrefix(rest.slice(half + 1)) };
  }
  const split = rest.indexOf(' b/');
  if (split === -1) return { oldPath: stripPrefix(rest), path: stripPrefix(rest) };
  return { oldPath: stripPrefix(rest.slice(0, split)), path: stripPrefix(rest.slice(split + 1)) };
}

/**
 * Turns `git diff` output into files, hunks and numbered lines. Header lines (`index`, `---`,
 * `+++`, modes) are consumed here so the view never prints them.
 */
export function parseDiff(patch: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let hunk: DiffHunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  let inBinaryPayload = false;

  for (const raw of patch.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      const paths = pathsFromHeader(raw);
      file = {
        path: paths.path,
        oldPath: null,
        status: 'modified',
        binary: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      if (paths.oldPath !== paths.path) file.oldPath = paths.oldPath;
      files.push(file);
      hunk = null;
      inBinaryPayload = false;
      continue;
    }
    if (!file || inBinaryPayload) continue;

    if (hunk) {
      const marker = raw.charAt(0);
      if (marker === '+') {
        hunk.lines.push({ kind: 'add', text: raw.slice(1), oldNo: null, newNo });
        newNo += 1;
        file.additions += 1;
        continue;
      }
      if (marker === '-') {
        hunk.lines.push({ kind: 'del', text: raw.slice(1), oldNo, newNo: null });
        oldNo += 1;
        file.deletions += 1;
        continue;
      }
      if (marker === ' ') {
        hunk.lines.push({ kind: 'ctx', text: raw.slice(1), oldNo, newNo });
        oldNo += 1;
        newNo += 1;
        continue;
      }
      if (marker === '\\') {
        hunk.lines.push({ kind: 'note', text: raw.slice(2), oldNo: null, newNo: null });
        continue;
      }
    }

    const range = HUNK.exec(raw);
    if (range) {
      oldNo = Number(range[1]);
      newNo = Number(range[2]);
      hunk = { context: range[3] ?? '', lines: [] };
      file.hunks.push(hunk);
    } else if (raw.startsWith('new file mode')) file.status = 'added';
    else if (raw.startsWith('deleted file mode')) file.status = 'deleted';
    else if (raw.startsWith('rename from ')) {
      file.status = 'renamed';
      file.oldPath = raw.slice('rename from '.length);
    } else if (raw.startsWith('rename to ')) file.path = raw.slice('rename to '.length);
    else if (raw.startsWith('GIT binary patch') || raw.startsWith('Binary files ')) {
      file.binary = true;
      inBinaryPayload = true;
    } else if (raw.startsWith('+++ ') && raw !== '+++ /dev/null')
      file.path = stripPrefix(raw.slice(4));
    else if (raw.startsWith('--- ') && raw !== '--- /dev/null' && file.status !== 'renamed') {
      const previous = stripPrefix(raw.slice(4));
      file.oldPath = previous === file.path ? null : previous;
    }
  }
  return files;
}

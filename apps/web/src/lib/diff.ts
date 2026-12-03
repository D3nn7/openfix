export type DiffLineKind = 'file' | 'meta' | 'hunk' | 'add' | 'del' | 'ctx';

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

export function parsePatch(patch: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let inHeader = false;
  for (const text of patch.split('\n')) {
    if (text.startsWith('diff --git')) {
      inHeader = true;
      lines.push({ kind: 'file', text });
    } else if (text.startsWith('@@')) {
      inHeader = false;
      lines.push({ kind: 'hunk', text });
    } else if (inHeader) {
      lines.push({ kind: 'meta', text });
    } else if (text.startsWith('+')) {
      lines.push({ kind: 'add', text });
    } else if (text.startsWith('-')) {
      lines.push({ kind: 'del', text });
    } else {
      lines.push({ kind: 'ctx', text });
    }
  }
  while (lines.at(-1)?.text === '') lines.pop();
  return lines;
}

/**
 * Agent Skills (https://agentskills.io): a folder with a SKILL.md whose frontmatter carries `name`
 * and `description`. The agents only see the catalog (name + description) and load the body on
 * demand with the `read_skill` tool.
 */
export const SKILL_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const MAX_SKILL_DESCRIPTION = 1024;
export const MAX_SKILL_FILES = 40;
export const MAX_SKILL_BYTES = 400 * 1024;

export type SkillOrigin = 'builtin' | 'external';

export interface Skill {
  name: string;
  description: string;
  origin: SkillOrigin;
  /** SKILL.md without the frontmatter. */
  body: string;
  /** Extra text files of the skill folder (references), keyed by relative path. */
  files: Record<string, string>;
  /** Hidden from the catalog unless the platform feature is on (for example `docker`). */
  requires?: 'docker';
}

export interface SkillSummary {
  name: string;
  description: string;
  origin: SkillOrigin;
  files: string[];
}

/** What the agents use; defined next to its consumer, implemented by the skills service. */
export interface SkillReader {
  catalog(): Promise<SkillSummary[]>;
  read(name: string, file?: string): Promise<string | null>;
}

export interface ParsedSkill {
  name: string;
  description: string;
  body: string;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' || first === "'") && first === last) return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** Reads the two keys the platform needs from the frontmatter; everything else is ignored. */
function readScalars(block: string): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = block.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1] as string;
    const rest = (match[2] ?? '').trim();
    if (rest === '>' || rest === '|' || rest === '>-' || rest === '|-') {
      const folded = rest.startsWith('>');
      const parts: string[] = [];
      while (index + 1 < lines.length && /^(\s+|$)/.test(lines[index + 1] ?? '')) {
        index += 1;
        parts.push((lines[index] ?? '').trim());
      }
      result[key] = parts
        .filter((part, i) => part || i > 0)
        .join(folded ? ' ' : '\n')
        .trim();
    } else {
      const continuation: string[] = [];
      while (index + 1 < lines.length && /^\s+\S/.test(lines[index + 1] ?? '')) {
        index += 1;
        continuation.push((lines[index] ?? '').trim());
      }
      result[key] = [unquote(rest), ...continuation].join(' ').trim();
    }
  }
  return result;
}

export function parseSkillMarkdown(raw: string): ParsedSkill {
  const match = FRONTMATTER.exec(raw.replace(/^\uFEFF/, ''));
  if (!match) throw new Error('SKILL.md has no frontmatter');
  const scalars = readScalars(match[1] ?? '');
  const name = scalars['name'] ?? '';
  const description = scalars['description'] ?? '';
  if (!SKILL_NAME_PATTERN.test(name))
    throw new Error('SKILL.md name must be lowercase letters, digits and "-" (max 64)');
  if (!description) throw new Error('SKILL.md has no description');
  return {
    name,
    description: description.slice(0, MAX_SKILL_DESCRIPTION),
    body: (match[2] ?? '').trim(),
  };
}

/** One line per skill for the system prompt. */
export function describeCatalog(skills: SkillSummary[]): string {
  const lines = skills.map((skill) => {
    const oneLine = skill.description.replace(/\s+/g, ' ').trim();
    const shortened = oneLine.length > 300 ? `${oneLine.slice(0, 297)}...` : oneLine;
    return `- ${skill.name}: ${shortened}`;
  });
  return `Skills (reusable playbooks). Load one with read_skill when its description matches what you are doing; do not load skills you do not need.\n${lines.join('\n')}`;
}

import { BUILTIN_SKILLS } from './builtin';
import type { Skill, SkillReader, SkillSummary } from './skill';

/** Skills the operator added from outside (pinned, reviewed); provided by the external catalog. */
export interface ExternalSkillSource {
  enabledSkills(): Promise<Skill[]>;
}

export interface RunSkillOptions {
  /** Docker testing is available for this run. */
  docker: boolean;
}

export class SkillsService {
  constructor(private readonly external: ExternalSkillSource | null = null) {}

  /** A fixed set of skills for one agent turn, so the catalog and the loaded bodies agree. */
  async forRun(options: RunSkillOptions): Promise<SkillReader> {
    const skills = new Map<string, Skill>();
    for (const skill of BUILTIN_SKILLS) {
      if (skill.requires === 'docker' && !options.docker) continue;
      skills.set(skill.name, skill);
    }
    for (const skill of (await this.external?.enabledSkills()) ?? []) {
      // Built-in skills win: an external skill never replaces the platform's own playbooks.
      if (!skills.has(skill.name)) skills.set(skill.name, skill);
    }
    return new FixedSkillReader([...skills.values()]);
  }
}

export class FixedSkillReader implements SkillReader {
  constructor(private readonly skills: Skill[]) {}

  async catalog(): Promise<SkillSummary[]> {
    return this.skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      origin: skill.origin,
      files: Object.keys(skill.files).sort(),
    }));
  }

  async read(name: string, file?: string): Promise<string | null> {
    const skill = this.skills.find((entry) => entry.name === name);
    if (!skill) return null;
    if (file === undefined) return skill.body;
    // Own keys only: a file called `constructor` must not resolve to Object.prototype members.
    return Object.hasOwn(skill.files, file) ? (skill.files[file] ?? null) : null;
  }
}

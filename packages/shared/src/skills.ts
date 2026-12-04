import { z } from 'zod';
import { isoDateSchema } from './common';

/** Well-known skill repositories offered as shortcuts; the skills inside are discovered live. */
export const SKILL_PRESETS = [
  {
    id: 'superpowers',
    label: 'Superpowers',
    repo: 'obra/superpowers',
    description: 'Debugging by root cause, verification before completion, planning playbooks.',
  },
  {
    id: 'trailofbits',
    label: 'Trail of Bits',
    repo: 'trailofbits/skills',
    description: 'Security audit and static analysis skills (CodeQL, Semgrep).',
  },
  {
    id: 'ponytail',
    label: 'Ponytail',
    repo: 'DietrichGebert/ponytail',
    description: 'Over-engineering audit. Can conflict with production hardening, use with care.',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    repo: 'anthropics/skills',
    description: 'Reference skills of the Agent Skills format.',
  },
] as const;

const REPO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/** `owner/repo` or a github.com URL of the repository. */
export const githubRepoSchema = z
  .string()
  .trim()
  .max(300)
  .transform((value) => value.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, ''))
  .transform((value) => value.split('/').slice(0, 2).join('/'))
  .refine((value) => REPO_PATTERN.test(value), 'Use owner/repo or a github.com URL');

export const gitRefSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9._/-]+$/, 'Invalid branch or tag name');

const repoPathSchema = z
  .string()
  .trim()
  .max(300)
  .regex(/^(?:[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)?$/, 'Invalid path')
  .refine((value) => !value.split('/').includes('..'), 'Invalid path');

export const builtinSkillSchema = z.object({
  name: z.string(),
  description: z.string(),
  /** Only offered to the agents when Docker testing is on. */
  requiresDocker: z.boolean(),
});
export type BuiltinSkill = z.infer<typeof builtinSkillSchema>;

export const skillUpdateSchema = z.object({
  commitSha: z.string(),
  fetchedAt: isoDateSchema,
});

export const externalSkillSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  repo: z.string(),
  path: z.string(),
  ref: z.string(),
  commitSha: z.string(),
  license: z.string().nullable(),
  enabled: z.boolean(),
  autoApply: z.boolean(),
  fileCount: z.number().int(),
  sizeBytes: z.number().int(),
  /** A newer version was fetched and waits for review. */
  update: skillUpdateSchema.nullable(),
  lastCheckedAt: isoDateSchema.nullable(),
  lastError: z.string().nullable(),
  url: z.string(),
});
export type ExternalSkill = z.infer<typeof externalSkillSchema>;

export const skillsOverviewSchema = z.object({
  builtin: z.array(builtinSkillSchema),
  external: z.array(externalSkillSchema),
});
export type SkillsOverview = z.infer<typeof skillsOverviewSchema>;

export const discoverSkillsInputSchema = z.object({
  repo: githubRepoSchema,
  ref: gitRefSchema.optional(),
});
export type DiscoverSkillsInput = z.infer<typeof discoverSkillsInputSchema>;

export const discoveredSkillSchema = z.object({
  path: z.string(),
  name: z.string(),
  alreadyAdded: z.boolean(),
});

export const discoverSkillsResultSchema = z.object({
  repo: z.string(),
  ref: z.string(),
  commitSha: z.string(),
  license: z.string().nullable(),
  skills: z.array(discoveredSkillSchema),
  /** The repository listing was cut off by GitHub; some skills may be missing. */
  truncated: z.boolean(),
});
export type DiscoverSkillsResult = z.infer<typeof discoverSkillsResultSchema>;

export const addSkillInputSchema = z.object({
  repo: githubRepoSchema,
  path: repoPathSchema,
  ref: gitRefSchema.optional(),
});
export type AddSkillInput = z.infer<typeof addSkillInputSchema>;

export const updateSkillInputSchema = z
  .object({ enabled: z.boolean(), autoApply: z.boolean() })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type UpdateSkillInput = z.infer<typeof updateSkillInputSchema>;

/** Names the reviewed version, so an update that arrived after the review is never applied blindly. */
export const applySkillInputSchema = z.object({ commitSha: z.string().regex(/^[0-9a-f]{40}$/) });
export type ApplySkillInput = z.infer<typeof applySkillInputSchema>;

export const skillContentSchema = z.object({
  name: z.string(),
  description: z.string(),
  origin: z.enum(['builtin', 'external']),
  body: z.string(),
  files: z.array(z.object({ path: z.string(), content: z.string() })),
});
export type SkillContent = z.infer<typeof skillContentSchema>;

export const skillDiffSchema = z.object({
  fromSha: z.string(),
  toSha: z.string(),
  patch: z.string(),
  files: z.array(
    z.object({
      path: z.string(),
      status: z.enum(['added', 'removed', 'modified']),
      additions: z.number().int(),
      deletions: z.number().int(),
    }),
  ),
});
export type SkillDiff = z.infer<typeof skillDiffSchema>;

export const skillCheckResultSchema = z.object({
  checked: z.number().int(),
  updatesAvailable: z.number().int(),
  applied: z.number().int(),
  failed: z.number().int(),
});
export type SkillCheckResult = z.infer<typeof skillCheckResultSchema>;

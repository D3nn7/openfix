import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { VERDICT_REASON_MAX, type Finding } from '@openfix/shared';

/**
 * Package types a scanner reports for the built image itself (system packages, runtimes baked in
 * by the builder). They are not listed in any manifest or lockfile of the repository.
 */
const IMAGE_PACKAGE_TYPES = new Set(['deb', 'apk', 'rpm', 'nix', 'binary']);

/** Files that let a repository decide what its image contains. */
const BUILD_CONFIG =
  /^(dockerfile(\..+)?|.+\.dockerfile|containerfile(\..+)?|nixpacks\.toml|railpack\.json)$/i;
const SKIPPED_DIRS = new Set(['.git', 'node_modules', 'vendor', 'target', 'dist', 'build']);
const MAX_DEPTH = 4;
const MAX_ENTRIES = 5000;

/** True when the checkout contains a Dockerfile or a builder configuration anywhere near the root. */
export async function hasImageBuildConfig(workspace: string): Promise<boolean> {
  let seen = 0;
  const walk = async (dir: string, depth: number): Promise<boolean> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      seen += 1;
      if (seen > MAX_ENTRIES) return false;
      if (entry.isFile() && BUILD_CONFIG.test(entry.name)) return true;
    }
    if (depth >= MAX_DEPTH) return false;
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIPPED_DIRS.has(entry.name)) continue;
      if (await walk(path.join(dir, entry.name), depth + 1)) return true;
    }
    return false;
  };
  return walk(workspace, 0);
}

export interface ImageFinding {
  finding: Finding;
  reason: string;
}

export interface FindingSplit {
  /** Judged by the platform without the agent. */
  image: ImageFinding[];
  /** Left for the agent, in their original order. */
  rest: Finding[];
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Findings in system packages or runtimes of the built image cannot be fixed in a repository that
 * has no Dockerfile or builder configuration: the platform builds the image, so only a newer
 * builder or base image helps. Researching each of them wastes the agent's step budget.
 */
export function splitImageFindings(
  findings: Finding[],
  repository: { hasImageBuildConfig: boolean },
): FindingSplit {
  if (repository.hasImageBuildConfig) return { image: [], rest: findings };
  const image: ImageFinding[] = [];
  const rest: Finding[] = [];
  for (const finding of findings) {
    const type = text(finding.details['packageType'])?.toLowerCase();
    if (!type || !IMAGE_PACKAGE_TYPES.has(type)) {
      rest.push(finding);
      continue;
    }
    const pkg = text(finding.details['package']) ?? 'The package';
    const version = text(finding.details['installedVersion']);
    const fixedIn = text(finding.details['fixedIn']);
    image.push({
      finding,
      reason:
        `${pkg}${version ? ` ${version}` : ''} is a ${type} package of the built image, not of the repository. The repository has no Dockerfile or builder configuration, so the fix${fixedIn ? ` (${fixedIn})` : ''} can only come from a newer base image or builder on the deployment side.`.slice(
          0,
          VERDICT_REASON_MAX,
        ),
    });
  }
  return { image, rest };
}

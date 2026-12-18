export interface BaseImage {
  ref: string;
  /** Stage name (`FROM x AS name`), null for unnamed stages. */
  stage: string | null;
  /** The image is the base of the last stage, so it is what gets deployed. */
  final: boolean;
}

export interface ParsedDockerfile {
  /** External base images in order of appearance (stage references and `scratch` are left out). */
  images: BaseImage[];
  /** The last stage could not be resolved to a concrete image (unset build argument). */
  unresolved: boolean;
}

const MAX_STAGES = 50;

/** Joins continuation lines and drops comments and blank lines. */
function instructions(text: string): string[] {
  const result: string[] = [];
  let current = '';
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (current === '' && (line === '' || line.startsWith('#'))) continue;
    if (current !== '' && line.startsWith('#')) continue;
    if (line.endsWith('\\')) {
      current += `${line.slice(0, -1)} `;
      continue;
    }
    result.push(`${current}${line}`.trim());
    current = '';
  }
  if (current.trim()) result.push(current.trim());
  return result;
}

function substitute(value: string, args: Map<string, string>): string | null {
  let unresolved = false;
  const replaced = value.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::?-([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
    (
      _match,
      braced: string | undefined,
      fallback: string | undefined,
      bare: string | undefined,
    ) => {
      const name = braced ?? bare ?? '';
      const found = args.get(name);
      if (found !== undefined && found !== '') return found;
      if (fallback !== undefined) return fallback;
      unresolved = true;
      return '';
    },
  );
  return unresolved ? null : replaced;
}

/** Base images of a Dockerfile, following the classic parser rules closely enough for FROM lines. */
export function parseDockerfile(text: string): ParsedDockerfile {
  const args = new Map<string, string>();
  /** Stage name (lower case) -> index in `images` of the external image it descends from. */
  const stages = new Map<string, number | null>();
  const images: BaseImage[] = [];
  let stageCount = 0;
  let lastIndex: number | null = null;
  let lastUnresolved = false;

  for (const line of instructions(text)) {
    const [keyword = '', ...restParts] = line.split(/\s+/);
    const instruction = keyword.toUpperCase();
    const rest = restParts.join(' ');

    if (instruction === 'ARG' && stageCount === 0) {
      const match = /^([A-Za-z_][A-Za-z0-9_]*)(?:=(.*))?$/.exec(rest.trim());
      if (match?.[1]) args.set(match[1], (match[2] ?? '').replace(/^["']|["']$/g, ''));
      continue;
    }
    if (instruction !== 'FROM') continue;
    if (stageCount >= MAX_STAGES) break;

    const tokens = rest.split(/\s+/).filter((token) => !token.startsWith('--'));
    const rawRef = tokens[0];
    if (!rawRef) continue;
    const asIndex = tokens.findIndex((token) => token.toUpperCase() === 'AS');
    const stageName = asIndex > 0 ? (tokens[asIndex + 1] ?? null) : null;
    stageCount += 1;

    const resolved = substitute(rawRef, args);
    let index: number | null = null;
    lastUnresolved = false;
    if (resolved === null) {
      lastUnresolved = true;
    } else if (resolved.toLowerCase() === 'scratch') {
      index = null;
    } else if (stages.has(resolved.toLowerCase())) {
      // FROM <earlier stage>: the deployed image descends from that stage's base.
      index = stages.get(resolved.toLowerCase()) ?? null;
    } else {
      images.push({ ref: resolved, stage: stageName, final: false });
      index = images.length - 1;
    }
    if (stageName) stages.set(stageName.toLowerCase(), index);
    lastIndex = index;
  }

  const finalImage = lastIndex === null ? undefined : images[lastIndex];
  if (finalImage) finalImage.final = true;
  return { images, unresolved: lastUnresolved };
}

/** Registry host of an image reference; Docker Hub (`docker.io`) when none is given. */
export function registryOf(ref: string): string {
  const first = ref.split('/')[0] ?? '';
  const hasHost =
    ref.includes('/') && (first.includes('.') || first.includes(':') || first === 'localhost');
  return hasHost ? first.toLowerCase() : 'docker.io';
}

export function isFromRegistry(ref: string, registry: string): boolean {
  return registryOf(ref) === registry.toLowerCase();
}

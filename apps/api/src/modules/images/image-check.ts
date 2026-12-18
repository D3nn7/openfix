import path from 'node:path';
import { imageCheckSchema, type ImageCheck, type ImageCheckStatus } from '@openfix/shared';
import { isFromRegistry, parseDockerfile } from './dockerfile';

export const IMAGE_CHECK_KEY = 'imageCheck';

/** What the source told us about how an application is built. */
export interface BuildInfo {
  buildPack: string | null;
  dockerfileLocation: string | null;
  baseDirectory: string | null;
  /** Image of a "Docker image" application, with tag. */
  dockerImage: string | null;
}

export function buildInfoOf(metadata: Record<string, unknown>): BuildInfo {
  const text = (key: string): string | null => {
    const value = metadata[key];
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  };
  return {
    buildPack: text('buildPack')?.toLowerCase() ?? null,
    dockerfileLocation: text('dockerfileLocation'),
    baseDirectory: text('baseDirectory'),
    dockerImage: text('dockerImage'),
  };
}

/** The stored check, but only while it was made against the registry that is configured now. */
export function readImageCheck(
  metadata: Record<string, unknown>,
  registry: string | null,
): ImageCheck | null {
  if (!registry) return null;
  const parsed = imageCheckSchema.safeParse(metadata[IMAGE_CHECK_KEY]);
  return parsed.success && parsed.data.registry === registry ? parsed.data : null;
}

/** Repository paths worth trying for the Dockerfile, in order. */
export function dockerfileCandidates(info: BuildInfo): string[] {
  const clean = (value: string): string => path.posix.normalize(`/${value}`).replace(/^\/+/, '');
  const configured = clean(
    path.posix.join('/', info.baseDirectory ?? '/', info.dockerfileLocation ?? 'Dockerfile'),
  );
  const candidates = [configured];
  if (!info.dockerfileLocation && configured !== 'Dockerfile') candidates.push('Dockerfile');
  return [...new Set(candidates.filter((entry) => entry && !entry.startsWith('..')))];
}

const unknown = (registry: string, note: string, source: string | null = null) => ({
  status: 'unknown' as const,
  registry,
  images: [],
  source,
  note,
});

export type ImageEvaluation = Omit<ImageCheck, 'checkedAt'>;

/** Judges a Dockerfile: the image that gets deployed decides, build stages only downgrade to partial. */
export function evaluateDockerfile(
  text: string,
  registry: string,
  source: string,
): ImageEvaluation {
  const parsed = parseDockerfile(text);
  const images = parsed.images.map((image) => ({
    ref: image.ref,
    stage: image.stage,
    hardened: isFromRegistry(image.ref, registry),
  }));
  const final = parsed.images.find((image) => image.final);
  if (!final) {
    return {
      ...unknown(
        registry,
        parsed.unresolved
          ? 'The base image comes from a build argument without a default value'
          : 'The Dockerfile has no external base image',
        source,
      ),
      images,
    };
  }
  const finalHardened = isFromRegistry(final.ref, registry);
  const status: ImageCheckStatus = !finalHardened
    ? 'standard'
    : images.every((image) => image.hardened)
      ? 'hardened'
      : 'partial';
  return { status, registry, images, source, note: null };
}

export function evaluateImageReference(ref: string, registry: string): ImageEvaluation {
  const hardened = isFromRegistry(ref, registry);
  return {
    status: hardened ? 'hardened' : 'standard',
    registry,
    images: [{ ref, stage: null, hardened }],
    source: 'Docker image',
    note: null,
  };
}

/** Build packs that have no Dockerfile we could read. */
export function evaluateWithoutDockerfile(
  info: BuildInfo,
  registry: string,
): ImageEvaluation | null {
  if (info.buildPack === 'dockerimage') {
    return info.dockerImage
      ? evaluateImageReference(info.dockerImage, registry)
      : unknown(registry, 'The Docker image of this application is not known');
  }
  if (info.buildPack === 'dockercompose')
    return unknown(registry, 'Docker Compose applications are not inspected yet');
  if (info.buildPack && info.buildPack !== 'dockerfile')
    return unknown(
      registry,
      `Built with ${info.buildPack}: there is no Dockerfile whose base image could be switched`,
    );
  return null;
}

export { unknown as unknownEvaluation };

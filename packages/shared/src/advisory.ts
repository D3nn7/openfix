import { z } from 'zod';
import { isoDateSchema } from './common';

export const advisoryReferenceSchema = z.object({
  label: z.string(),
  url: z.url(),
});
export type AdvisoryReference = z.infer<typeof advisoryReferenceSchema>;

export const advisorySchema = z.object({
  id: z.string(),
  summary: z.string().nullable(),
  details: z.string().nullable(),
  aliases: z.array(z.string()),
  published: isoDateSchema.nullable(),
  modified: isoDateSchema.nullable(),
  severities: z.array(z.object({ type: z.string(), score: z.string() })),
  fixedVersions: z.array(z.string()),
  references: z.array(advisoryReferenceSchema),
});
export type Advisory = z.infer<typeof advisorySchema>;

const CVE_PATTERN = /^CVE-\d{4}-\d{4,}$/i;
const GHSA_PATTERN = /^GHSA(-[a-z0-9]{4}){3}$/i;
export const ADVISORY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,79}$/;

export const isCveId = (value: string): boolean => CVE_PATTERN.test(value);

function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\/[^\s]+$/i.test(value);
}

export function advisoryIdOf(details: Record<string, unknown>): string | null {
  const id = details['vulnerabilityId'];
  return typeof id === 'string' && ADVISORY_ID_PATTERN.test(id) ? id : null;
}

function aliasesOf(details: Record<string, unknown>): string[] {
  const aliases = details['aliases'];
  return Array.isArray(aliases)
    ? aliases.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function referencesFor(id: string): AdvisoryReference[] {
  const safe = encodeURIComponent(id);
  if (isCveId(id)) {
    const upper = id.toUpperCase();
    return [
      { label: `NVD ${upper}`, url: `https://nvd.nist.gov/vuln/detail/${upper}` },
      { label: `CVE.org ${upper}`, url: `https://www.cve.org/CVERecord?id=${upper}` },
      { label: `OSV ${upper}`, url: `https://osv.dev/vulnerability/${upper}` },
    ];
  }
  if (GHSA_PATTERN.test(id)) {
    return [
      { label: `GitHub ${id}`, url: `https://github.com/advisories/${safe}` },
      { label: `OSV ${id}`, url: `https://osv.dev/vulnerability/${safe}` },
    ];
  }
  return [{ label: `OSV ${id}`, url: `https://osv.dev/vulnerability/${safe}` }];
}

export function vulnerabilityReferences(details: Record<string, unknown>): AdvisoryReference[] {
  const id = advisoryIdOf(details);
  if (!id) return [];
  const ids = [id, ...aliasesOf(details).filter((alias) => ADVISORY_ID_PATTERN.test(alias))];
  const references = ids.flatMap(referencesFor);
  const advisoryUrl = details['advisoryUrl'];
  if (isHttpUrl(advisoryUrl)) references.push({ label: 'Advisory', url: advisoryUrl });
  const seen = new Set<string>();
  return references.filter((reference) => {
    if (seen.has(reference.url)) return false;
    seen.add(reference.url);
    return true;
  });
}

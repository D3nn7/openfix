import { ADVISORY_ID_PATTERN, advisoryIdOf, type Advisory } from '@openfix/shared';
import { z } from 'zod';
import type { Clock } from '../../platform/clock';
import { HttpError, requestJson, type FetchFn } from '../../platform/http/request';
import type { Logger } from '../../platform/logger';
import type { FindingsService } from './findings.service';

export interface AdvisoryLookup {
  lookup(id: string): Promise<Advisory | null>;
}

const osvSchema = z.looseObject({
  id: z.string(),
  summary: z.string().optional(),
  details: z.string().optional(),
  aliases: z.array(z.string()).default([]),
  published: z.string().optional(),
  modified: z.string().optional(),
  severity: z.array(z.looseObject({ type: z.string(), score: z.string() })).default([]),
  affected: z
    .array(
      z.looseObject({
        ranges: z
          .array(
            z.looseObject({
              events: z.array(z.record(z.string(), z.string())).default([]),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
  references: z.array(z.looseObject({ type: z.string().optional(), url: z.string() })).default([]),
});

const MAX_DETAILS = 3000;
const OSV_HOST = 'https://api.osv.dev';

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

export class OsvAdvisoryLookup implements AdvisoryLookup {
  constructor(private readonly fetchFn: FetchFn) {}

  async lookup(id: string): Promise<Advisory | null> {
    if (!ADVISORY_ID_PATTERN.test(id)) return null;
    try {
      const response = await requestJson({
        fetch: this.fetchFn,
        url: `${OSV_HOST}/v1/vulns/${encodeURIComponent(id)}`,
        timeoutMs: 8000,
      });
      return toAdvisory(osvSchema.parse(response.json));
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    }
  }
}

function toAdvisory(osv: z.infer<typeof osvSchema>): Advisory {
  const fixed = osv.affected.flatMap((entry) =>
    entry.ranges.flatMap((range) =>
      range.events.map((event) => event['fixed']).filter((value) => value !== undefined),
    ),
  );
  return {
    id: osv.id,
    summary: osv.summary ?? null,
    details: osv.details ? osv.details.slice(0, MAX_DETAILS) : null,
    aliases: osv.aliases.slice(0, 20),
    published: osv.published ?? null,
    modified: osv.modified ?? null,
    severities: osv.severity.map((entry) => ({ type: entry.type, score: entry.score })),
    fixedVersions: [...new Set(fixed)].slice(0, 10),
    references: osv.references
      .filter((reference) => isHttpUrl(reference.url))
      .slice(0, 12)
      .map((reference) => ({ label: reference.type ?? 'Reference', url: reference.url })),
  };
}

const HIT_TTL_MS = 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 500;

export class AdvisoryService {
  private readonly cache = new Map<string, { value: Advisory | null; expires: number }>();

  constructor(
    private readonly findings: FindingsService,
    private readonly lookup: AdvisoryLookup,
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {}

  async forFinding(findingId: string): Promise<Advisory | null> {
    const finding = await this.findings.get(findingId);
    const id = finding.kind === 'vulnerability' ? advisoryIdOf(finding.details) : null;
    if (!id) return null;
    const now = this.clock().getTime();
    const cached = this.cache.get(id);
    if (cached && cached.expires > now) return cached.value;
    let value: Advisory | null = null;
    let ttl = HIT_TTL_MS;
    try {
      value = await this.lookup.lookup(id);
      if (!value) ttl = MISS_TTL_MS;
    } catch (error) {
      this.logger.warn({ err: error, id }, 'advisory lookup failed');
      ttl = MISS_TTL_MS;
    }
    if (this.cache.size >= MAX_ENTRIES) this.cache.clear();
    this.cache.set(id, { value, expires: now + ttl });
    return value;
  }
}

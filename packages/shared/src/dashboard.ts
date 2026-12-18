import { z } from 'zod';
import { findingSchema } from './findings';
import { runSchema } from './runs';
import { severitySchema } from './severity';

export const dashboardSchema = z.object({
  openBySeverity: z.record(severitySchema, z.number().int()),
  /** Open vulnerabilities that cannot be fixed now and are not part of `openBySeverity`. */
  awaitingFix: z.number().int(),
  /** The same findings by reason. Both are 0 while the setting is off. */
  notFixable: z.object({ noUpstreamFix: z.number().int(), blocked: z.number().int() }),
  /** Base-image summary; null while hardened images are switched off. */
  hardenedImages: z
    .object({
      registry: z.string(),
      applications: z.number().int(),
      hardened: z.number().int(),
      partial: z.number().int(),
      standard: z.number().int(),
      unknown: z.number().int(),
      /** Applications that are not checked yet. */
      pending: z.number().int(),
    })
    .nullable(),
  resources: z.object({ total: z.number().int(), excluded: z.number().int() }),
  runs: z.object({ active: z.number().int(), last24h: z.number().int() }),
  lastCheckAt: z.string().nullable(),
  recentFindings: z.array(findingSchema),
  recentRuns: z.array(runSchema),
});
export type Dashboard = z.infer<typeof dashboardSchema>;

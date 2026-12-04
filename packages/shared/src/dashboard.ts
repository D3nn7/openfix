import { z } from 'zod';
import { findingSchema } from './findings';
import { runSchema } from './runs';
import { severitySchema } from './severity';

export const dashboardSchema = z.object({
  openBySeverity: z.record(severitySchema, z.number().int()),
  /** Open vulnerabilities that have no upstream fix yet and are not part of `openBySeverity`. */
  awaitingFix: z.number().int(),
  resources: z.object({ total: z.number().int(), excluded: z.number().int() }),
  runs: z.object({ active: z.number().int(), last24h: z.number().int() }),
  lastCheckAt: z.string().nullable(),
  recentFindings: z.array(findingSchema),
  recentRuns: z.array(runSchema),
});
export type Dashboard = z.infer<typeof dashboardSchema>;

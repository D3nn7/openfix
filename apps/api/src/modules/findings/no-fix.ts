import { sql, type SQL } from 'drizzle-orm';
import { findingAssessments, findings } from '../../platform/db/schema';

/** Where the "separate findings without an upstream fix" setting is read from. */
export interface FindingPolicy {
  separateNoFix(): Promise<boolean>;
}

/**
 * A vulnerability the source reports as not fixable upstream yet. Once the source reports a fix
 * the flag flips on the next check and the finding counts as needed again.
 */
export function isNoFix(kind: string, details: Record<string, unknown>): boolean {
  return kind === 'vulnerability' && details['fixAvailable'] === false;
}

/** SQL twin of {@link isNoFix} for the `findings` table. */
export function upstreamNoFixCondition(): SQL {
  // coalesce: a missing flag must read as "false", not NULL, or `not (...)` would drop the row.
  return sql`(${findings.kind} = 'vulnerability' and coalesce(${findings.details}->>'fixAvailable', '') = 'false')`;
}

/** A pre-analysis or a fix run found that this vulnerability cannot be fixed in the repository. */
export function blockedCondition(): SQL {
  return sql`(${findings.kind} = 'vulnerability' and exists (
    select 1 from ${findingAssessments}
    where ${findingAssessments.findingId} = ${findings.id} and ${findingAssessments.verdict} = 'blocked'
  ))`;
}

/** Findings that cannot be fixed now: no upstream fix, or blocked. */
export function noFixCondition(): SQL {
  return sql`(${upstreamNoFixCondition()} or ${blockedCondition()})`;
}

/** Condition that keeps findings that cannot be fixed now out of counts, when the setting is on. */
export function neededCondition(separateNoFix: boolean): SQL {
  return separateNoFix ? sql`not ${noFixCondition()}` : sql`true`;
}

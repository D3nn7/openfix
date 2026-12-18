/** Plain JSON data: what survives a round trip through JSON (no undefined, no Dates, no NaN). */
function plain(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value ?? null));
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Compares two JSON values by content. Key order does not matter: Postgres `jsonb` stores keys
 * sorted by length, so a value read back from the database never matches its source by string.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  return canonical(plain(a)) === canonical(plain(b));
}

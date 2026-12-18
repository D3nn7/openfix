/**
 * Best-effort removal of credentials from text that leaves the server in an export. Agents read
 * repositories, so a transcript can contain whatever the repository contains. This is a safety
 * net, not a guarantee: read an export before you share it.
 */
const MASK = '[redacted]';

const PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, MASK],
  // Tokens with a recognisable prefix.
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, MASK],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, MASK],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, MASK],
  [/\bAKIA[0-9A-Z]{16}\b/g, MASK],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, MASK],
  [/\bdckr_pat_[A-Za-z0-9_-]{10,}\b/g, MASK],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, MASK],
  // Credentials inside URLs: https://user:password@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+(@)/gi, `$1${MASK}$2`],
  // Authorization headers.
  [/\b(Authorization:\s*(?:Bearer|Basic|Token)\s+)[^\s"']+/gi, `$1${MASK}`],
  // key=value / key: value for names that hold secrets (.env files, CLI flags, YAML).
  [
    /\b([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key)[A-Za-z0-9_.-]*["']?\s*[:=]\s*)(?!\[redacted\])("[^"\n]+"|'[^'\n]+'|[^\s"',;]+)/gi,
    `$1${MASK}`,
  ],
];

export function redactText(text: string): string {
  let result = text;
  for (const [pattern, replacement] of PATTERNS) result = result.replace(pattern, replacement);
  return result;
}

const SECRET_KEY =
  /(password|passwd|secret|api[_-]?key|private[_-]?key|authorization|^token$|access[_-]?token)/i;

/**
 * Applies `redactText` to every string inside a JSON-like value, without changing its shape.
 * String values under keys that name a secret are replaced as a whole.
 */
export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redactText(value) as T;
  if (Array.isArray(value)) return value.map((entry) => redactDeep(entry)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        typeof entry === 'string' && SECRET_KEY.test(key) ? MASK : redactDeep(entry),
      ]),
    ) as T;
  }
  return value;
}

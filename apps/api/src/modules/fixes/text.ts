export function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars * 0.6);
  const tail = maxChars - head;
  const omitted = text.length - head - tail;
  return `${text.slice(0, head)}\n... [${omitted} characters omitted] ...\n${text.slice(text.length - tail)}`;
}

export function slugify(value: string, maxLength = 30): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');
  return slug || 'fix';
}

export function firstLine(text: string, maxChars = 120): string {
  const line = text.split('\n')[0]?.trim() ?? '';
  return line.length > maxChars ? `${line.slice(0, maxChars - 1)}…` : line;
}

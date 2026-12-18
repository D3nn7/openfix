import type { z } from 'zod';

export type Validation<T> =
  { data: T; errors: null } | { data: null; errors: Record<string, string> };

export function validate<S extends z.ZodType>(schema: S, value: unknown): Validation<z.infer<S>> {
  const result = schema.safeParse(value);
  if (result.success) return { data: result.data, errors: null };
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = String(issue.path[0] ?? '_');
    errors[key] ??= issue.message;
  }
  return { data: null, errors };
}

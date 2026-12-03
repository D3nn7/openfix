import { apiErrorSchema } from '@openfix/shared';
import type { z } from 'zod';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function onUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export async function request<S extends z.ZodType>(
  method: Method,
  path: string,
  schema: S,
  body?: unknown,
): Promise<z.infer<S>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError('Cannot reach the OpenFix API', 0, 'network');
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const parsed = apiErrorSchema.safeParse(payload);
    if (response.status === 401 && !path.startsWith('/api/auth/login')) unauthorizedHandler?.();
    if (parsed.success) {
      throw new ApiError(
        parsed.data.error.message,
        response.status,
        parsed.data.error.code,
        parsed.data.error.details,
      );
    }
    throw new ApiError(`Request failed (${response.status})`, response.status, 'unknown');
  }

  const result = schema.safeParse(payload);
  if (!result.success) throw new ApiError('Unexpected response from the API', 502, 'bad_response');
  return result.data;
}

export const get = <S extends z.ZodType>(path: string, schema: S) => request('GET', path, schema);
export const post = <S extends z.ZodType>(path: string, schema: S, body?: unknown) =>
  request('POST', path, schema, body ?? {});
export const put = <S extends z.ZodType>(path: string, schema: S, body: unknown) =>
  request('PUT', path, schema, body);
export const patch = <S extends z.ZodType>(path: string, schema: S, body: unknown) =>
  request('PATCH', path, schema, body);
export const del = <S extends z.ZodType>(path: string, schema: S) =>
  request('DELETE', path, schema);

export function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong';
}

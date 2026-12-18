export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number = 400,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (what: string): AppError =>
  new AppError('not_found', `${what} not found`, 404);

export const forbidden = (message: string): AppError => new AppError('forbidden', message, 403);

export const conflict = (message: string): AppError => new AppError('conflict', message, 409);

export const badRequest = (message: string, details?: unknown): AppError =>
  new AppError('bad_request', message, 400, details);

export const unauthorized = (message = 'Authentication required'): AppError =>
  new AppError('unauthorized', message, 401);

export const upstream = (message: string): AppError => new AppError('upstream_error', message, 502);

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

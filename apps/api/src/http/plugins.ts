import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';
import type { Container } from '../container';
import { AppError } from '../platform/errors';

export const SESSION_COOKIE = 'openfix_session';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function registerPlugins(app: FastifyInstance, container: Container): Promise<void> {
  const { config, auth } = container;

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  app.decorateRequest('user', null);
  app.decorateRequest('sessionToken', null);

  app.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof AppError) {
      return reply
        .status(error.status)
        .send({ error: { code: error.code, message: error.message, details: error.details } });
    }
    if (hasZodFastifySchemaValidationErrors(error)) {
      return reply.status(400).send({
        error: { code: 'validation_error', message: 'Invalid request', details: error.validation },
      });
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (
      typeof statusCode === 'number' &&
      statusCode >= 400 &&
      statusCode < 500 &&
      !isResponseSerializationError(error)
    ) {
      const message = error instanceof Error ? error.message : 'Request failed';
      return reply.status(statusCode).send({ error: { code: 'request_error', message } });
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply
      .status(500)
      .send({ error: { code: 'internal_error', message: 'Internal server error' } });
  });

  app.setNotFoundHandler((_request, reply) =>
    reply.status(404).send({ error: { code: 'not_found', message: 'Route not found' } }),
  );

  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/')) return;
    const origin = request.headers.origin;
    if (origin && !SAFE_METHODS.has(request.method)) {
      const allowed = origin === config.appOrigin || safeHost(origin) === request.headers.host;
      if (!allowed) throw new AppError('forbidden_origin', 'Cross-origin request blocked', 403);
    }
    const token = request.cookies[SESSION_COOKIE] ?? null;
    if (token) {
      const result = await auth.authenticate(token);
      if (result) {
        request.user = result.user;
        request.sessionToken = token;
        if (result.refreshed)
          setSessionCookie(reply, config.cookieSecure, token, result.refreshed.expiresAt);
      }
    }
    if (!request.routeOptions.config.public && !request.user) {
      throw new AppError('unauthorized', 'Authentication required', 401);
    }
  });
}

export function setSessionCookie(
  reply: { setCookie: (name: string, value: string, options: Record<string, unknown>) => unknown },
  secure: boolean,
  token: string,
  expiresAt: Date,
): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    expires: expiresAt,
  });
}

function safeHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

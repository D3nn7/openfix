import {
  changePasswordSchema,
  loginSchema,
  meSchema,
  okSchema,
  setupAdminSchema,
  setupStatusSchema,
} from '@openfix/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Container } from '../../container';
import { SESSION_COOKIE, setSessionCookie } from '../../http/plugins';
import { unauthorized } from '../../platform/errors';

export const authRoutes: FastifyPluginAsyncZod<{ container: Container }> = async (
  app,
  { container },
) => {
  const { auth, setup, config } = container;
  const limit = { rateLimit: { max: 10, timeWindow: '1 minute' } };

  app.get(
    '/api/setup/status',
    { config: { public: true }, schema: { response: { 200: setupStatusSchema } } },
    () => setup.status(),
  );

  app.post(
    '/api/setup/admin',
    {
      config: { public: true, ...limit },
      schema: { body: setupAdminSchema, response: { 201: meSchema } },
    },
    async (request, reply) => {
      const session = await auth.setupAdmin(request.body.email, request.body.password);
      setSessionCookie(reply, config.cookieSecure, session.token, session.expiresAt);
      return reply.status(201).send(session.user);
    },
  );

  app.post('/api/setup/complete', { schema: { response: { 200: okSchema } } }, async () => {
    await setup.complete();
    return { ok: true as const };
  });

  app.post(
    '/api/auth/login',
    {
      config: { public: true, ...limit },
      schema: { body: loginSchema, response: { 200: meSchema } },
    },
    async (request, reply) => {
      const session = await auth.login(request.body.email, request.body.password);
      setSessionCookie(reply, config.cookieSecure, session.token, session.expiresAt);
      return session.user;
    },
  );

  app.post(
    '/api/auth/logout',
    { schema: { response: { 200: okSchema } } },
    async (request, reply) => {
      if (request.sessionToken) await auth.logout(request.sessionToken);
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
      return { ok: true as const };
    },
  );

  app.get('/api/auth/me', { schema: { response: { 200: meSchema } } }, async (request) => {
    if (!request.user) throw unauthorized();
    return request.user;
  });

  app.post(
    '/api/auth/password',
    { config: limit, schema: { body: changePasswordSchema, response: { 200: okSchema } } },
    async (request) => {
      if (!request.user) throw unauthorized();
      await auth.changePassword(
        request.user.id,
        request.body.currentPassword,
        request.body.newPassword,
        request.sessionToken,
      );
      return { ok: true as const };
    },
  );
};

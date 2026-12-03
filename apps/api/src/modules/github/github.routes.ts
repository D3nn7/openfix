import { githubManifestResponseSchema, githubStatusSchema, okSchema } from '@openfix/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../container';

export const githubRoutes: FastifyPluginAsyncZod<{ container: Container }> = async (
  app,
  { container },
) => {
  const { github } = container;

  app.get('/api/github/status', { schema: { response: { 200: githubStatusSchema } } }, () =>
    github.status(),
  );

  app.post(
    '/api/github/manifest',
    { schema: { response: { 200: githubManifestResponseSchema } } },
    () => github.createManifest(),
  );

  app.get(
    '/api/github/callback',
    { schema: { querystring: z.object({ code: z.string().min(1), state: z.string().min(1) }) } },
    async (request, reply) => {
      await github.completeManifest(request.query.code, request.query.state);
      return reply.redirect('/settings/github?github=created');
    },
  );

  app.get('/api/github/setup', async (_request, reply) => {
    github.invalidate();
    return reply.redirect('/settings/github?github=installed');
  });

  app.post(
    '/api/github/refresh',
    { schema: { response: { 200: githubStatusSchema } } },
    async () => {
      github.invalidate();
      return github.status();
    },
  );

  app.delete('/api/github/app', { schema: { response: { 200: okSchema } } }, async () => {
    await github.disconnect();
    return { ok: true as const };
  });
};

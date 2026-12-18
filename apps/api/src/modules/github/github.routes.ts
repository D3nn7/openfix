import {
  githubAccessInputSchema,
  githubInstallLinkSchema,
  githubManifestInputSchema,
  githubManifestResponseSchema,
  githubStatusSchema,
  okSchema,
} from '@openfix/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../container';
import { badRequest } from '../../platform/errors';

export const githubRoutes: FastifyPluginAsyncZod<{ container: Container }> = async (
  app,
  { container },
) => {
  const { github } = container;

  app.get('/api/github/status', { schema: { response: { 200: githubStatusSchema } } }, () =>
    github.status(),
  );

  // The body is optional: an empty request means "public app under the user".
  app.post(
    '/api/github/manifest',
    { schema: { response: { 200: githubManifestResponseSchema } } },
    (request) => {
      const input = githubManifestInputSchema.safeParse(request.body ?? {});
      if (!input.success) throw badRequest('Invalid organization name');
      return github.createManifest(input.data);
    },
  );

  app.post(
    '/api/github/install',
    { schema: { response: { 200: githubInstallLinkSchema } } },
    async () => ({ url: await github.createInstallLink() }),
  );

  app.put(
    '/api/github/access',
    { schema: { body: githubAccessInputSchema, response: { 200: githubStatusSchema } } },
    (request) => github.setAllowedAccounts(request.body.allowedAccounts),
  );

  app.get(
    '/api/github/callback',
    { schema: { querystring: z.object({ code: z.string().min(1), state: z.string().min(1) }) } },
    async (request, reply) => {
      await github.completeManifest(request.query.code, request.query.state);
      return reply.redirect('/settings/github?github=created');
    },
  );

  app.get(
    '/api/github/setup',
    {
      schema: {
        querystring: z.object({
          installation_id: z.coerce.number().int().positive().optional(),
          state: z.string().max(200).optional(),
        }),
      },
    },
    async (request, reply) => {
      const { installation_id: installationId, state } = request.query;
      const account = installationId ? await github.completeInstall(state, installationId) : null;
      if (!installationId) github.invalidate();
      return reply.redirect(
        account
          ? `/settings/github?github=installed&account=${encodeURIComponent(account)}`
          : '/settings/github?github=installed',
      );
    },
  );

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

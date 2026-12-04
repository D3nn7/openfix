import {
  addSkillInputSchema,
  applySkillInputSchema,
  discoverSkillsInputSchema,
  discoverSkillsResultSchema,
  externalSkillSchema,
  okSchema,
  skillCheckResultSchema,
  skillContentSchema,
  skillDiffSchema,
  skillsOverviewSchema,
  updateSkillInputSchema,
} from '@openfix/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../container';

const idParams = z.object({ id: z.uuid() });
const nameParams = z.object({ name: z.string().max(64) });

export const skillRoutes: FastifyPluginAsyncZod<{ container: Container }> = async (
  app,
  { container },
) => {
  const { externalSkills } = container;

  app.get('/api/skills', { schema: { response: { 200: skillsOverviewSchema } } }, () =>
    externalSkills.overview(),
  );

  app.post(
    '/api/skills/discover',
    { schema: { body: discoverSkillsInputSchema, response: { 200: discoverSkillsResultSchema } } },
    (request) => externalSkills.discover(request.body),
  );

  app.post(
    '/api/skills',
    { schema: { body: addSkillInputSchema, response: { 201: externalSkillSchema } } },
    async (request, reply) => reply.status(201).send(await externalSkills.add(request.body)),
  );

  app.post('/api/skills/check', { schema: { response: { 200: skillCheckResultSchema } } }, () =>
    externalSkills.checkAll(),
  );

  app.get(
    '/api/skills/builtin/:name',
    { schema: { params: nameParams, response: { 200: skillContentSchema } } },
    (request) => externalSkills.builtinContent(request.params.name),
  );

  app.get(
    '/api/skills/:id',
    { schema: { params: idParams, response: { 200: skillContentSchema } } },
    (request) => externalSkills.content(request.params.id),
  );

  app.patch(
    '/api/skills/:id',
    {
      schema: {
        params: idParams,
        body: updateSkillInputSchema,
        response: { 200: externalSkillSchema },
      },
    },
    (request) => externalSkills.update(request.params.id, request.body),
  );

  app.delete(
    '/api/skills/:id',
    { schema: { params: idParams, response: { 200: okSchema } } },
    async (request) => {
      await externalSkills.remove(request.params.id);
      return { ok: true as const };
    },
  );

  app.get(
    '/api/skills/:id/diff',
    { schema: { params: idParams, response: { 200: skillDiffSchema } } },
    (request) => externalSkills.diff(request.params.id),
  );

  app.post(
    '/api/skills/:id/apply',
    {
      schema: {
        params: idParams,
        body: applySkillInputSchema,
        response: { 200: externalSkillSchema },
      },
    },
    (request) => externalSkills.apply(request.params.id, request.body),
  );

  app.post(
    '/api/skills/:id/dismiss',
    { schema: { params: idParams, response: { 200: externalSkillSchema } } },
    (request) => externalSkills.dismiss(request.params.id),
  );

  app.post(
    '/api/skills/:id/check',
    { schema: { params: idParams, response: { 200: externalSkillSchema } } },
    (request) => externalSkills.checkOne(request.params.id),
  );
};

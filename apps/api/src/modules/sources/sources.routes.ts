import {
  advisorySchema,
  analysisSchema,
  bulkFindingActionSchema,
  bulkFindingResultSchema,
  createSourceSchema,
  findingQuerySchema,
  findingSchema,
  imageCheckSchema,
  okSchema,
  resourceSchema,
  sourceSchema,
  sourceTestResultSchema,
  testSourceSchema,
  updateResourceSchema,
  updateSourceSchema,
} from '@openfix/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../container';

const idParams = z.object({ id: z.uuid() });

export const sourceRoutes: FastifyPluginAsyncZod<{ container: Container }> = async (
  app,
  { container },
) => {
  const { sources, scheduler, resources, findings, advisories, analysis, images } = container;

  app.get('/api/sources', { schema: { response: { 200: z.array(sourceSchema) } } }, () =>
    sources.list(),
  );

  app.post(
    '/api/sources',
    { schema: { body: createSourceSchema, response: { 201: sourceSchema } } },
    async (request, reply) => {
      const created = await sources.create(request.body);
      await scheduler.checkNow(created.id);
      return reply.status(201).send(created);
    },
  );

  app.post(
    '/api/sources/test',
    { schema: { body: testSourceSchema, response: { 200: sourceTestResultSchema } } },
    (request) => sources.test(request.body),
  );

  app.patch(
    '/api/sources/:id',
    { schema: { params: idParams, body: updateSourceSchema, response: { 200: sourceSchema } } },
    (request) => sources.update(request.params.id, request.body),
  );

  app.delete(
    '/api/sources/:id',
    { schema: { params: idParams, response: { 200: okSchema } } },
    async (request) => {
      await sources.remove(request.params.id);
      return { ok: true as const };
    },
  );

  app.post(
    '/api/sources/:id/check',
    { schema: { params: idParams, response: { 202: okSchema } } },
    async (request, reply) => {
      await scheduler.checkNow(request.params.id);
      return reply.status(202).send({ ok: true as const });
    },
  );

  app.get('/api/resources', { schema: { response: { 200: z.array(resourceSchema) } } }, () =>
    resources.list(),
  );

  app.patch(
    '/api/resources/:id',
    { schema: { params: idParams, body: updateResourceSchema, response: { 200: resourceSchema } } },
    (request) => resources.update(request.params.id, request.body),
  );

  app.post(
    '/api/resources/:id/analysis',
    { schema: { params: idParams, response: { 202: analysisSchema } } },
    async (request, reply) => reply.status(202).send(await analysis.request(request.params.id)),
  );

  app.post(
    '/api/resources/:id/image-check',
    { schema: { params: idParams, response: { 200: imageCheckSchema.nullable() } } },
    (request) => images.checkNow(request.params.id),
  );

  app.get(
    '/api/findings',
    { schema: { querystring: findingQuerySchema, response: { 200: z.array(findingSchema) } } },
    (request) => findings.list(request.query),
  );

  app.get(
    '/api/findings/:id',
    { schema: { params: idParams, response: { 200: findingSchema } } },
    (request) => findings.get(request.params.id),
  );

  app.get(
    '/api/findings/:id/advisory',
    { schema: { params: idParams, response: { 200: advisorySchema.nullable() } } },
    (request) => advisories.forFinding(request.params.id),
  );

  app.post(
    '/api/findings/bulk',
    { schema: { body: bulkFindingActionSchema, response: { 200: bulkFindingResultSchema } } },
    (request) => findings.bulk(request.body),
  );

  app.post(
    '/api/findings/:id/fixability/reset',
    { schema: { params: idParams, response: { 200: findingSchema } } },
    (request) => findings.resetFixability(request.params.id),
  );

  app.post(
    '/api/findings/:id/ignore',
    { schema: { params: idParams, response: { 200: findingSchema } } },
    (request) => findings.setStatus(request.params.id, 'ignored'),
  );

  app.post(
    '/api/findings/:id/reopen',
    { schema: { params: idParams, response: { 200: findingSchema } } },
    (request) => findings.setStatus(request.params.id, 'open'),
  );
};

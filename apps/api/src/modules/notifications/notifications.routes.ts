import {
  createTargetSchema,
  deliveryResultSchema,
  NOTIFICATION_EVENTS,
  notificationLogSchema,
  okSchema,
  targetSchema,
  testUrlsSchema,
  updateTargetSchema,
} from '@openfix/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../container';

const idParams = z.object({ id: z.uuid() });

export const notificationRoutes: FastifyPluginAsyncZod<{ container: Container }> = async (
  app,
  { container },
) => {
  const { notifications } = container;

  app.get('/api/notification-events', () => NOTIFICATION_EVENTS);

  app.get(
    '/api/notification-targets',
    { schema: { response: { 200: z.array(targetSchema) } } },
    () => notifications.list(),
  );

  app.post(
    '/api/notification-targets',
    { schema: { body: createTargetSchema, response: { 201: targetSchema } } },
    async (request, reply) => reply.status(201).send(await notifications.create(request.body)),
  );

  app.patch(
    '/api/notification-targets/:id',
    { schema: { params: idParams, body: updateTargetSchema, response: { 200: targetSchema } } },
    (request) => notifications.update(request.params.id, request.body),
  );

  app.delete(
    '/api/notification-targets/:id',
    { schema: { params: idParams, response: { 200: okSchema } } },
    async (request) => {
      await notifications.remove(request.params.id);
      return { ok: true as const };
    },
  );

  app.post(
    '/api/notification-targets/:id/test',
    { schema: { params: idParams, response: { 200: deliveryResultSchema } } },
    (request) => notifications.sendTest(request.params.id),
  );

  app.post(
    '/api/notification-targets/test',
    { schema: { body: testUrlsSchema, response: { 200: deliveryResultSchema } } },
    (request) => notifications.testUrls(request.body.urls),
  );

  app.get(
    '/api/notifications/log',
    { schema: { response: { 200: z.array(notificationLogSchema) } } },
    () => notifications.history(),
  );
};

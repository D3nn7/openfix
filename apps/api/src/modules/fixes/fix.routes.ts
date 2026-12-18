import {
  bulkRunResultSchema,
  bulkRunSchema,
  createRunSchema,
  okSchema,
  postMessageSchema,
  runDiffSchema,
  runEventRecordSchema,
  runSchema,
  sandboxEntrySchema,
  type RunEventRecord,
} from '@openfix/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../container';
import { unauthorized } from '../../platform/errors';

const idParams = z.object({ id: z.uuid() });
const POLL_MS = 700;
const KEEPALIVE_MS = 15_000;

export const fixRoutes: FastifyPluginAsyncZod<{ container: Container }> = async (
  app,
  { container },
) => {
  const { fixes, runs } = container;

  app.get(
    '/api/runs',
    {
      schema: {
        querystring: z.object({ limit: z.coerce.number().int().min(1).max(200).default(100) }),
        response: { 200: z.array(runSchema) },
      },
    },
    (request) => fixes.list(request.query.limit),
  );

  app.post(
    '/api/runs',
    { schema: { body: createRunSchema, response: { 201: runSchema } } },
    async (request, reply) => reply.status(201).send(await fixes.start(request.body, 'manual')),
  );

  app.post(
    '/api/runs/bulk',
    { schema: { body: bulkRunSchema, response: { 201: bulkRunResultSchema } } },
    async (request, reply) => reply.status(201).send(await fixes.startMany(request.body)),
  );

  app.get(
    '/api/runs/:id',
    { schema: { params: idParams, response: { 200: runSchema } } },
    (request) => fixes.get(request.params.id),
  );

  app.post(
    '/api/runs/:id/messages',
    { schema: { params: idParams, body: postMessageSchema, response: { 200: okSchema } } },
    async (request) => {
      if (!request.user) throw unauthorized();
      await fixes.postMessage(request.params.id, request.body.text, request.user.email);
      return { ok: true as const };
    },
  );

  app.post(
    '/api/runs/:id/cancel',
    { schema: { params: idParams, response: { 200: runSchema } } },
    (request) => fixes.cancel(request.params.id),
  );

  app.post(
    '/api/runs/:id/approve',
    { schema: { params: idParams, response: { 200: runSchema } } },
    (request) => fixes.approve(request.params.id),
  );

  app.delete(
    '/api/runs/:id/sandbox',
    { schema: { params: idParams, response: { 200: runSchema } } },
    (request) => fixes.destroySandbox(request.params.id),
  );

  app.get(
    '/api/runs/:id/events',
    {
      schema: {
        params: idParams,
        querystring: z.object({ after: z.coerce.number().int().min(0).default(0) }),
        response: { 200: z.array(runEventRecordSchema) },
      },
    },
    (request) => fixes.events(request.params.id, request.query.after),
  );

  app.get(
    '/api/runs/:id/diff',
    { schema: { params: idParams, response: { 200: runDiffSchema } } },
    (request) => fixes.diff(request.params.id),
  );

  app.get(
    '/api/runs/:id/files',
    {
      schema: {
        params: idParams,
        querystring: z.object({ path: z.string().default('/workspace') }),
        response: { 200: z.array(sandboxEntrySchema) },
      },
    },
    (request) => fixes.listFiles(request.params.id, request.query.path),
  );

  app.get(
    '/api/runs/:id/file',
    {
      schema: {
        params: idParams,
        querystring: z.object({ path: z.string().min(1) }),
        response: {
          200: z.object({ content: z.string(), truncated: z.boolean(), binary: z.boolean() }),
        },
      },
    },
    (request) => fixes.readFile(request.params.id, request.query.path),
  );

  app.get(
    '/api/runs/:id/stream',
    {
      schema: {
        params: idParams,
        querystring: z.object({ after: z.coerce.number().int().min(0).default(0) }),
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      await runs.get(id);
      const lastEventId = Number(request.headers['last-event-id']);
      let cursor =
        Number.isFinite(lastEventId) && lastEventId > 0 ? lastEventId : request.query.after;
      let lastRunJson = '';
      let closed = false;
      let lastWrite = Date.now();

      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      request.raw.on('close', () => {
        closed = true;
      });

      const send = (event: string, data: unknown, eventId?: number): void => {
        raw.write(
          `${eventId !== undefined ? `id: ${eventId}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
        );
        lastWrite = Date.now();
      };

      while (!closed) {
        try {
          const run = await runs.getDto(id);
          const runJson = JSON.stringify(run);
          if (runJson !== lastRunJson) {
            lastRunJson = runJson;
            send('run', run);
          }
          const batch: RunEventRecord[] = await runs.eventsAfter(id, cursor, 200);
          for (const record of batch) {
            send('event', record, record.id);
            cursor = record.id;
          }
          if (batch.length === 0 && Date.now() - lastWrite > KEEPALIVE_MS) {
            raw.write(': keepalive\n\n');
            lastWrite = Date.now();
          }
        } catch (error) {
          request.log.warn({ err: error }, 'run stream error');
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      raw.end();
    },
  );
};

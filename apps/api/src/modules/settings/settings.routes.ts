import {
  autofixSchema,
  developerInputSchema,
  developerSchema,
  findingsSettingsSchema,
  fixSchema,
  hardenedImagesInputSchema,
  hardenedImagesSchema,
  llmInputSchema,
  llmSchema,
  llmTestResultSchema,
  promptSchema,
  scheduleSchema,
} from '@openfix/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Container } from '../../container';

export const settingsRoutes: FastifyPluginAsyncZod<{ container: Container }> = async (
  app,
  { container },
) => {
  const { settings, llm } = container;

  app.get('/api/settings/schedule', { schema: { response: { 200: scheduleSchema } } }, () =>
    settings.getSchedule(),
  );
  app.put(
    '/api/settings/schedule',
    { schema: { body: scheduleSchema, response: { 200: scheduleSchema } } },
    (request) => settings.setSchedule(request.body),
  );

  app.get('/api/settings/autofix', { schema: { response: { 200: autofixSchema } } }, () =>
    settings.getAutofix(),
  );
  app.put(
    '/api/settings/autofix',
    { schema: { body: autofixSchema, response: { 200: autofixSchema } } },
    (request) => settings.setAutofix(request.body),
  );

  app.get('/api/settings/findings', { schema: { response: { 200: findingsSettingsSchema } } }, () =>
    settings.getFindings(),
  );
  app.put(
    '/api/settings/findings',
    { schema: { body: findingsSettingsSchema, response: { 200: findingsSettingsSchema } } },
    (request) => settings.setFindings(request.body),
  );

  app.get('/api/settings/developer', { schema: { response: { 200: developerSchema } } }, () =>
    settings.getDeveloper(),
  );
  app.put(
    '/api/settings/developer',
    { schema: { body: developerInputSchema, response: { 200: developerSchema } } },
    (request) => settings.setDeveloper(request.body),
  );

  app.get('/api/settings/fix', { schema: { response: { 200: fixSchema } } }, () =>
    settings.getFix(),
  );
  app.put(
    '/api/settings/fix',
    { schema: { body: fixSchema, response: { 200: fixSchema } } },
    (request) => settings.setFix(request.body),
  );

  app.get(
    '/api/settings/hardened-images',
    { schema: { response: { 200: hardenedImagesSchema } } },
    () => settings.getHardenedImages(),
  );
  app.put(
    '/api/settings/hardened-images',
    { schema: { body: hardenedImagesInputSchema, response: { 200: hardenedImagesSchema } } },
    (request) => settings.setHardenedImages(request.body),
  );

  app.get('/api/settings/llm', { schema: { response: { 200: llmSchema } } }, () =>
    settings.getLlm(),
  );
  app.put(
    '/api/settings/llm',
    { schema: { body: llmInputSchema, response: { 200: llmSchema } } },
    (request) => settings.setLlm(request.body),
  );
  app.post(
    '/api/settings/llm/test',
    {
      schema: {
        body: llmInputSchema.partial({ apiKey: true }),
        response: { 200: llmTestResultSchema },
      },
    },
    (request) => llm.test(request.body),
  );

  app.get('/api/settings/prompt', { schema: { response: { 200: promptSchema } } }, async () => ({
    systemPrompt: await settings.getSystemPrompt(),
  }));
  app.put(
    '/api/settings/prompt',
    { schema: { body: promptSchema, response: { 200: promptSchema } } },
    async (request) => ({
      systemPrompt: await settings.setSystemPrompt(request.body.systemPrompt),
    }),
  );
};

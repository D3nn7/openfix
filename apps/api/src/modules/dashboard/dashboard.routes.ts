import { componentStatusSchema, dashboardSchema } from '@openfix/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../container';

export const dashboardRoutes: FastifyPluginAsyncZod<{ container: Container }> = async (
  app,
  { container },
) => {
  app.get('/api/dashboard', { schema: { response: { 200: dashboardSchema } } }, () =>
    container.dashboard.overview(),
  );
  app.get(
    '/api/system/health',
    { schema: { response: { 200: z.array(componentStatusSchema) } } },
    () => container.dashboard.components(),
  );
};

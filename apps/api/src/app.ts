import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { sql } from 'drizzle-orm';
import type { Container } from './container';
import { registerPlugins } from './http/plugins';
import { authRoutes } from './modules/auth/auth.routes';
import { dashboardRoutes } from './modules/dashboard/dashboard.routes';
import { developerRoutes } from './modules/developer/developer.routes';
import { fixRoutes } from './modules/fixes/fix.routes';
import { githubRoutes } from './modules/github/github.routes';
import { notificationRoutes } from './modules/notifications/notifications.routes';
import { settingsRoutes } from './modules/settings/settings.routes';
import { skillRoutes } from './modules/skills/skills.routes';
import { sourceRoutes } from './modules/sources/sources.routes';

export async function buildApp(container: Container): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: container.logger,
    // A plain number makes Fastify trust nobody, so the hops are counted here.
    trustProxy: (_address, hop) => hop < container.config.env.TRUST_PROXY_HOPS,
    bodyLimit: 1024 * 1024,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await registerPlugins(app, container);

  app.get('/api/health', { config: { public: true } }, async () => {
    await container.db.execute(sql`select 1`);
    return { status: 'ok' };
  });

  await app.register(authRoutes, { container });
  await app.register(settingsRoutes, { container });
  await app.register(sourceRoutes, { container });
  await app.register(notificationRoutes, { container });
  await app.register(githubRoutes, { container });
  await app.register(fixRoutes, { container });
  await app.register(skillRoutes, { container });
  await app.register(dashboardRoutes, { container });
  await app.register(developerRoutes, { container });

  return app;
}

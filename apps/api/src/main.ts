import path from 'node:path';
import { buildApp } from './app';
import { loadConfig } from './config/env';
import { createContainer } from './container';
import { loadSecretBox } from './platform/crypto/secretbox';
import { createEmbeddedDatabase, createPostgresDatabase } from './platform/db/client';
import { createLogger } from './platform/logger';
import { createWorker } from './worker';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.env.LOG_LEVEL);
  const role = config.env.OPENFIX_ROLE;

  const database = config.env.DATABASE_URL
    ? createPostgresDatabase(config.env.DATABASE_URL)
    : await createEmbeddedDatabase(path.join(config.env.DATA_DIR, 'pglite'));
  await database.migrate();

  const box = await loadSecretBox({
    secretKey: config.env.SECRET_KEY,
    dataDir: config.env.DATA_DIR,
  });
  const container = createContainer({ config, logger, db: database.db, box });

  const app = role === 'worker' ? null : await buildApp(container);
  const worker = role === 'api' ? null : createWorker(container);

  if (app) await app.listen({ host: config.env.HOST, port: config.env.PORT });
  worker?.start();
  logger.info({ role, port: app ? config.env.PORT : undefined }, 'openfix started');

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    await worker?.stop();
    await app?.close();
    await database.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});

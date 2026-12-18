import path from 'node:path';
import { runResetAdminPassword, RESET_USAGE } from './cli/reset-admin-password';
import { terminalIo } from './cli/terminal';
import { loadConfig } from './config/env';
import { createEmbeddedDatabase, createPostgresDatabase } from './platform/db/client';

const USAGE = `OpenFix command line

Commands:
  reset-admin-password   Set a new admin password (recovery)

Run a command with --help for its options.`;

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === '--help' || command === '-h') {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (command !== 'reset-admin-password') {
    process.stderr.write(`Unknown command: ${command}\n\n${USAGE}\n`);
    return 1;
  }
  if (rest.includes('--help') || rest.includes('-h')) {
    process.stdout.write(`${RESET_USAGE}\n`);
    return 0;
  }

  const config = loadConfig();
  if (!config.env.DATABASE_URL && !rest.includes('--offline')) {
    process.stderr.write(
      'This instance uses the embedded database, which only one process can open. Stop OpenFix first, then run the command again with --offline.\n',
    );
    return 1;
  }
  const database = config.env.DATABASE_URL
    ? createPostgresDatabase(config.env.DATABASE_URL)
    : await createEmbeddedDatabase(path.join(config.env.DATA_DIR, 'pglite'));
  try {
    return await runResetAdminPassword(rest, terminalIo, database.db);
  } finally {
    await database.close();
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  },
);

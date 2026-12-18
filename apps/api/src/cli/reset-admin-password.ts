import { generateToken } from '../platform/crypto/tokens';
import type { Database } from '../platform/db/client';
import { AppError, errorMessage } from '../platform/errors';
import { resetAdminPassword } from '../modules/auth/recovery';

export interface CliIo {
  isTty: boolean;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Reads a line without echoing it. */
  promptHidden(question: string): Promise<string>;
  readStdin(): Promise<string>;
}

export interface ResetArgs {
  email?: string;
  passwordStdin: boolean;
  generate: boolean;
  /** Embedded database only: the operator confirms that OpenFix is stopped. */
  offline: boolean;
  help: boolean;
}

export const RESET_USAGE = `Usage: node dist/cli.js reset-admin-password [options]

Sets a new password for the admin account when the old one is lost. All sessions of the account
are signed out. Run it where OpenFix runs, for example:
  docker compose exec api node dist/cli.js reset-admin-password

Options:
  --email <address>   Account to reset (only needed when several accounts exist)
  --generate          Create a random password and print it once
  --password-stdin    Read the new password from stdin (for scripts)
  --offline           Embedded database (no DATABASE_URL): confirm that OpenFix is stopped
  -h, --help          Show this help

Without --generate or --password-stdin the command asks for the password in the terminal.`;

export function parseResetArgs(argv: string[]): ResetArgs {
  const args: ResetArgs = { passwordStdin: false, generate: false, offline: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === '--generate') args.generate = true;
    else if (arg === '--password-stdin') args.passwordStdin = true;
    else if (arg === '--offline') args.offline = true;
    else if (arg === '--email' || arg.startsWith('--email=')) {
      const value = arg === '--email' ? argv[++index] : arg.slice('--email='.length);
      if (!value || value.startsWith('--')) throw new Error('--email needs an address');
      args.email = value;
    } else throw new Error(`Unknown option: ${arg}`);
  }
  if (args.generate && args.passwordStdin)
    throw new Error('Use either --generate or --password-stdin, not both');
  return args;
}

async function choosePassword(
  args: ResetArgs,
  io: CliIo,
): Promise<{ password: string; generated: boolean }> {
  if (args.generate) return { password: generateToken(18), generated: true };
  if (args.passwordStdin) {
    const password = (await io.readStdin()).replace(/\r?\n$/, '');
    if (!password) throw new Error('Nothing was read from stdin');
    return { password, generated: false };
  }
  if (!io.isTty) {
    throw new Error(
      'No terminal available. Use --generate or --password-stdin (with docker compose exec -T).',
    );
  }
  const first = await io.promptHidden('New password (at least 12 characters): ');
  const second = await io.promptHidden('Repeat the password: ');
  if (first !== second) throw new Error('The passwords do not match');
  return { password: first, generated: false };
}

/** Returns the process exit code. */
export async function runResetAdminPassword(
  argv: string[],
  io: CliIo,
  db: Database,
): Promise<number> {
  try {
    const args = parseResetArgs(argv);
    if (args.help) {
      io.stdout(`${RESET_USAGE}\n`);
      return 0;
    }
    const { password, generated } = await choosePassword(args, io);
    const result = await resetAdminPassword(db, { password, email: args.email });
    io.stderr(
      `Password for ${result.email} changed. ${result.revokedSessions} session(s) signed out.\n`,
    );
    if (generated) {
      io.stderr('New password (shown once, change it after signing in):\n');
      io.stdout(`${password}\n`);
    }
    return 0;
  } catch (error) {
    io.stderr(`${error instanceof AppError ? error.message : errorMessage(error)}\n`);
    return 1;
  }
}

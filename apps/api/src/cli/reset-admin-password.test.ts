import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../modules/auth/auth.service';
import { resetAdminPassword } from '../modules/auth/recovery';
import { systemClock } from '../platform/clock';
import type { DatabaseHandle } from '../platform/db/client';
import { sessions, users } from '../platform/db/schema';
import { createTestDatabase } from '../test/db';
import { parseResetArgs, runResetAdminPassword, type CliIo } from './reset-admin-password';

let handle: DatabaseHandle;
let auth: AuthService;

beforeAll(async () => {
  handle = await createTestDatabase();
  auth = new AuthService(handle.db, systemClock);
});
afterAll(async () => {
  await handle.close();
});
beforeEach(async () => {
  await handle.db.delete(users);
});

function fakeIo(options: { tty?: boolean; prompts?: string[]; stdin?: string } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const prompts = [...(options.prompts ?? [])];
  const io: CliIo = {
    isTty: options.tty ?? false,
    stdout: (text) => void out.push(text),
    stderr: (text) => void err.push(text),
    promptHidden: async () => prompts.shift() ?? '',
    readStdin: async () => options.stdin ?? '',
  };
  return { io, out, err };
}

describe('resetAdminPassword', () => {
  it('replaces the password and signs every session out', async () => {
    await auth.setupAdmin('admin@example.com', 'the-old-password');
    const second = await auth.login('admin@example.com', 'the-old-password');

    const result = await resetAdminPassword(handle.db, { password: 'a-brand-new-password' });

    expect(result).toEqual({ email: 'admin@example.com', revokedSessions: 2 });
    expect(await auth.authenticate(second.token)).toBeNull();
    await expect(auth.login('admin@example.com', 'the-old-password')).rejects.toThrow(
      'Invalid email or password',
    );
    const session = await auth.login('admin@example.com', 'a-brand-new-password');
    expect(session.user.email).toBe('admin@example.com');
  });

  it('rejects short passwords and leaves the account alone', async () => {
    await auth.setupAdmin('admin@example.com', 'the-old-password');
    await expect(resetAdminPassword(handle.db, { password: 'short' })).rejects.toThrow(
      '12 to 256 characters',
    );
    await expect(auth.login('admin@example.com', 'the-old-password')).resolves.toBeDefined();
  });

  it('explains that there is nothing to reset on a fresh install', async () => {
    await expect(
      resetAdminPassword(handle.db, { password: 'a-brand-new-password' }),
    ).rejects.toThrow('no admin account yet');
  });

  it('matches the email case-insensitively and names the known accounts otherwise', async () => {
    await auth.setupAdmin('admin@example.com', 'the-old-password');
    await expect(
      resetAdminPassword(handle.db, {
        password: 'a-brand-new-password',
        email: 'ADMIN@example.com',
      }),
    ).resolves.toMatchObject({ email: 'admin@example.com' });
    await expect(
      resetAdminPassword(handle.db, { password: 'a-brand-new-password', email: 'who@example.com' }),
    ).rejects.toThrow('Existing accounts: admin@example.com');
  });

  it('asks for --email when several accounts exist', async () => {
    await handle.db.insert(users).values([
      { email: 'a@example.com', passwordHash: 'x' },
      { email: 'b@example.com', passwordHash: 'x' },
    ]);
    await expect(
      resetAdminPassword(handle.db, { password: 'a-brand-new-password' }),
    ).rejects.toThrow('pass --email');
    await resetAdminPassword(handle.db, {
      password: 'a-brand-new-password',
      email: 'b@example.com',
    });
    const [b] = await handle.db.select().from(users).where(eq(users.email, 'b@example.com'));
    expect(b?.passwordHash.startsWith('scrypt$')).toBe(true);
    const left = await handle.db.select().from(sessions);
    expect(left).toHaveLength(0);
  });
});

describe('parseResetArgs', () => {
  it('reads flags and both email spellings', () => {
    expect(parseResetArgs(['--generate', '--email', 'a@b.de'])).toMatchObject({
      generate: true,
      email: 'a@b.de',
    });
    expect(parseResetArgs(['--email=a@b.de', '--password-stdin'])).toMatchObject({
      passwordStdin: true,
      email: 'a@b.de',
    });
  });

  it('rejects unknown options and contradicting flags', () => {
    expect(() => parseResetArgs(['--nope'])).toThrow('Unknown option');
    expect(() => parseResetArgs(['--email'])).toThrow('needs an address');
    expect(() => parseResetArgs(['--generate', '--password-stdin'])).toThrow('not both');
  });
});

describe('runResetAdminPassword', () => {
  beforeEach(async () => {
    await auth.setupAdmin('admin@example.com', 'the-old-password');
  });

  it('asks twice in a terminal', async () => {
    const { io, err } = fakeIo({ tty: true, prompts: ['typed-by-a-human', 'typed-by-a-human'] });
    expect(await runResetAdminPassword([], io, handle.db)).toBe(0);
    expect(err.join('')).toContain('Password for admin@example.com changed');
    await expect(auth.login('admin@example.com', 'typed-by-a-human')).resolves.toBeDefined();
  });

  it('stops when the two entries differ', async () => {
    const { io, err } = fakeIo({ tty: true, prompts: ['first-password-1', 'second-password-2'] });
    expect(await runResetAdminPassword([], io, handle.db)).toBe(1);
    expect(err.join('')).toContain('do not match');
    await expect(auth.login('admin@example.com', 'the-old-password')).resolves.toBeDefined();
  });

  it('reads the password from stdin and strips the trailing newline', async () => {
    const { io } = fakeIo({ stdin: 'piped-in-password\n' });
    expect(await runResetAdminPassword(['--password-stdin'], io, handle.db)).toBe(0);
    await expect(auth.login('admin@example.com', 'piped-in-password')).resolves.toBeDefined();
  });

  it('generates a password, prints it on stdout only and keeps it out of the messages', async () => {
    const { io, out, err } = fakeIo();
    expect(await runResetAdminPassword(['--generate'], io, handle.db)).toBe(0);
    const password = out.join('').trim();
    expect(password.length).toBeGreaterThanOrEqual(20);
    expect(err.join('')).not.toContain(password);
    await expect(auth.login('admin@example.com', password)).resolves.toBeDefined();
  });

  it('refuses to guess without a terminal', async () => {
    const { io, err } = fakeIo();
    expect(await runResetAdminPassword([], io, handle.db)).toBe(1);
    expect(err.join('')).toContain('No terminal');
  });

  it('prints the usage for --help without touching the account', async () => {
    const { io, out } = fakeIo();
    expect(await runResetAdminPassword(['--help'], io, handle.db)).toBe(0);
    expect(out.join('')).toContain('reset-admin-password');
  });
});

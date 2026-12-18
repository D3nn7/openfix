import { passwordSchema } from '@openfix/shared';
import { eq } from 'drizzle-orm';
import { hashPassword } from '../../platform/crypto/password';
import type { Database } from '../../platform/db/client';
import { sessions, users } from '../../platform/db/schema';
import { AppError, badRequest } from '../../platform/errors';

export interface RecoveryResult {
  email: string;
  /** Sessions that were signed out because of the reset. */
  revokedSessions: number;
}

/**
 * Operator-side recovery when the admin password is lost. It runs next to the database (see the
 * `reset-admin-password` CLI), so it needs no current password. All sessions of the account end.
 */
export async function resetAdminPassword(
  db: Database,
  input: { password: string; email?: string | undefined },
): Promise<RecoveryResult> {
  const parsed = passwordSchema.safeParse(input.password);
  if (!parsed.success) throw badRequest('The password must have 12 to 256 characters');

  const accounts = await db.select({ id: users.id, email: users.email }).from(users);
  if (accounts.length === 0) {
    throw new AppError(
      'no_admin',
      'There is no admin account yet. Open OpenFix in the browser to create it.',
      404,
    );
  }
  const wanted = input.email?.trim().toLowerCase();
  const account = wanted
    ? accounts.find((entry) => entry.email.toLowerCase() === wanted)
    : accounts.length === 1
      ? accounts[0]
      : undefined;
  if (!account) {
    const known = accounts.map((entry) => entry.email).join(', ');
    throw new AppError(
      'account_not_found',
      wanted
        ? `No account with the email ${wanted}. Existing accounts: ${known}`
        : `Several accounts exist, pass --email. Existing accounts: ${known}`,
      404,
    );
  }

  const passwordHash = await hashPassword(parsed.data);
  return db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash }).where(eq(users.id, account.id));
    const revoked = await tx
      .delete(sessions)
      .where(eq(sessions.userId, account.id))
      .returning({ tokenHash: sessions.tokenHash });
    return { email: account.email, revokedSessions: revoked.length };
  });
}

import { and, count, eq, lt, ne, sql } from 'drizzle-orm';
import type { Clock } from '../../platform/clock';
import { hashPassword, verifyPassword } from '../../platform/crypto/password';
import { generateToken, sha256 } from '../../platform/crypto/tokens';
import type { Database } from '../../platform/db/client';
import { sessions, users } from '../../platform/db/schema';
import { AppError, conflict } from '../../platform/errors';

const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const SETUP_LOCK_ID = 727001;
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;
const DUMMY_HASH =
  'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export interface SessionUser {
  id: string;
  email: string;
}

export interface SessionInfo {
  token: string;
  expiresAt: Date;
  user: SessionUser;
}

export class AuthService {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async hasAdmin(): Promise<boolean> {
    const [row] = await this.db.select({ value: count() }).from(users);
    return (row?.value ?? 0) > 0;
  }

  async setupAdmin(email: string, password: string): Promise<SessionInfo> {
    const passwordHash = await hashPassword(password);
    const user = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${SETUP_LOCK_ID})`);
      const [existing] = await tx.select({ value: count() }).from(users);
      if ((existing?.value ?? 0) > 0) throw conflict('Setup is already completed');
      const [created] = await tx
        .insert(users)
        .values({ email, passwordHash })
        .returning({ id: users.id, email: users.email });
      if (!created) throw new Error('User insert returned no row');
      return created;
    });
    return this.createSession(user);
  }

  async login(email: string, password: string): Promise<SessionInfo> {
    const [user] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    const valid = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !valid)
      throw new AppError('invalid_credentials', 'Invalid email or password', 401);
    await this.db.update(users).set({ lastLoginAt: this.clock() }).where(eq(users.id, user.id));
    return this.createSession({ id: user.id, email: user.email });
  }

  async authenticate(
    token: string,
  ): Promise<{ user: SessionUser; refreshed: SessionInfo | null } | null> {
    const tokenHash = sha256(token);
    const [row] = await this.db
      .select({
        expiresAt: sessions.expiresAt,
        createdAt: sessions.createdAt,
        userId: users.id,
        email: users.email,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);
    if (!row) return null;
    const now = this.clock();
    if (row.expiresAt <= now) {
      await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
      return null;
    }
    const user = { id: row.userId, email: row.email };
    const remaining = row.expiresAt.getTime() - now.getTime();
    if (SESSION_TTL_MS - remaining > REFRESH_AFTER_MS) {
      const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
      await this.db.update(sessions).set({ expiresAt }).where(eq(sessions.tokenHash, tokenHash));
      return { user, refreshed: { token, expiresAt, user } };
    }
    return { user, refreshed: null };
  }

  async logout(token: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    currentToken: string | null,
  ): Promise<void> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new AppError('invalid_credentials', 'Current password is incorrect', 403);
    }
    await this.db
      .update(users)
      .set({ passwordHash: await hashPassword(newPassword) })
      .where(eq(users.id, userId));
    const keep = currentToken ? sha256(currentToken) : '';
    await this.db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), ne(sessions.tokenHash, keep)));
  }

  async pruneExpired(): Promise<void> {
    await this.db.delete(sessions).where(lt(sessions.expiresAt, this.clock()));
  }

  private async createSession(user: SessionUser): Promise<SessionInfo> {
    const token = generateToken();
    const expiresAt = new Date(this.clock().getTime() + SESSION_TTL_MS);
    await this.db.insert(sessions).values({ tokenHash: sha256(token), userId: user.id, expiresAt });
    return { token, expiresAt, user };
  }
}

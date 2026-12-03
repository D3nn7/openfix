import { eq } from 'drizzle-orm';
import type { ZodType } from 'zod';
import type { SecretBox } from '../crypto/secretbox';
import type { Database } from '../db/client';
import { settings } from '../db/schema';

export class SettingsStore {
  constructor(
    private readonly db: Database,
    private readonly box: SecretBox,
  ) {}

  async getJson<T extends object>(key: string, schema: ZodType<T>, defaults: T): Promise<T> {
    const row = await this.read(key);
    if (!row) return defaults;
    const parsed = schema.safeParse({ ...defaults, ...(JSON.parse(row.value) as object) });
    return parsed.success ? parsed.data : defaults;
  }

  async setJson(key: string, value: object): Promise<void> {
    await this.write(key, JSON.stringify(value), false);
  }

  async getSecret(key: string): Promise<string | null> {
    const row = await this.read(key);
    return row ? this.box.open(row.value) : null;
  }

  async setSecret(key: string, value: string): Promise<void> {
    await this.write(key, this.box.seal(value), true);
  }

  async getSecretJson<T>(key: string, schema: ZodType<T>): Promise<T | null> {
    const raw = await this.getSecret(key);
    if (raw === null) return null;
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  }

  async setSecretJson(key: string, value: object): Promise<void> {
    await this.setSecret(key, JSON.stringify(value));
  }

  async has(key: string): Promise<boolean> {
    return (await this.read(key)) !== null;
  }

  async delete(key: string): Promise<void> {
    await this.db.delete(settings).where(eq(settings.key, key));
  }

  private async read(key: string): Promise<{ value: string; encrypted: boolean } | null> {
    const [row] = await this.db.select().from(settings).where(eq(settings.key, key)).limit(1);
    return row ?? null;
  }

  private async write(key: string, value: string, encrypted: boolean): Promise<void> {
    await this.db
      .insert(settings)
      .values({ key, value, encrypted, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value, encrypted, updatedAt: new Date() },
      });
  }
}

import { asc, eq } from 'drizzle-orm';
import type { Database } from '../../platform/db/client';
import { externalSkills } from '../../platform/db/schema';

export type ExternalSkillRow = typeof externalSkills.$inferSelect;
export type NewExternalSkill = typeof externalSkills.$inferInsert;
export type ExternalSkillPatch = Partial<Omit<NewExternalSkill, 'id' | 'createdAt'>>;

export class ExternalSkillsRepo {
  constructor(private readonly db: Database) {}

  list(): Promise<ExternalSkillRow[]> {
    return this.db.select().from(externalSkills).orderBy(asc(externalSkills.name));
  }

  async get(id: string): Promise<ExternalSkillRow | null> {
    const [row] = await this.db.select().from(externalSkills).where(eq(externalSkills.id, id));
    return row ?? null;
  }

  async insert(values: NewExternalSkill): Promise<ExternalSkillRow> {
    const [row] = await this.db.insert(externalSkills).values(values).returning();
    if (!row) throw new Error('Skill insert returned no row');
    return row;
  }

  async update(id: string, patch: ExternalSkillPatch, now: Date): Promise<ExternalSkillRow | null> {
    const [row] = await this.db
      .update(externalSkills)
      .set({ ...patch, updatedAt: now })
      .where(eq(externalSkills.id, id))
      .returning();
    return row ?? null;
  }

  async remove(id: string): Promise<boolean> {
    const rows = await this.db
      .delete(externalSkills)
      .where(eq(externalSkills.id, id))
      .returning({ id: externalSkills.id });
    return rows.length > 0;
  }
}

import { randomBytes } from 'node:crypto';
import { SecretBox } from '../platform/crypto/secretbox';
import { createEmbeddedDatabase, type DatabaseHandle } from '../platform/db/client';

export async function createTestDatabase(): Promise<DatabaseHandle> {
  const handle = await createEmbeddedDatabase();
  await handle.migrate();
  return handle;
}

export function createTestSecretBox(): SecretBox {
  return SecretBox.fromKey(randomBytes(32));
}

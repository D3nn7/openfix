import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password';
import { loadSecretBox, SecretBox } from './secretbox';

describe('SecretBox', () => {
  it('round-trips and never repeats ciphertext', () => {
    const box = SecretBox.fromKey(randomBytes(32));
    const a = box.seal('token-123');
    const b = box.seal('token-123');
    expect(a).not.toEqual(b);
    expect(box.open(a)).toBe('token-123');
  });

  it('rejects tampered ciphertext', () => {
    const box = SecretBox.fromKey(randomBytes(32));
    const sealed = box.seal('secret');
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => box.open(parts.join('.'))).toThrow();
  });

  it('rejects keys with the wrong size', () => {
    expect(() => SecretBox.fromKey(randomBytes(16))).toThrow(/32 bytes/);
  });

  it('creates and reuses a key file', async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'openfix-key-'));
    const first = await loadSecretBox({ dataDir });
    const second = await loadSecretBox({ dataDir });
    expect(second.open(first.seal('hello'))).toBe('hello');
  });
});

describe('password hashing', () => {
  it('verifies the right password only', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(await verifyPassword('correct horse battery', hash)).toBe(true);
    expect(await verifyPassword('wrong horse battery', hash)).toBe(false);
  });

  it('rejects malformed hashes', async () => {
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });
});

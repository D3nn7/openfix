import { describe, expect, it } from 'vitest';
import { redactDeep, redactText } from './redact';

describe('redactText', () => {
  it('removes tokens with a known prefix', () => {
    const text = [
      'github ghs_abcdefghijklmnopqrstuvwxyz0123456789',
      'pat github_pat_11ABCDEFG0123456789_abcdefghijklmnop',
      'key sk-ant-api03-abcdefghijklmnopqrstuv',
      'aws AKIAIOSFODNN7EXAMPLE',
      'docker dckr_pat_abcdefghijk',
    ].join('\n');
    const result = redactText(text);
    expect(result).not.toMatch(/ghs_abc|github_pat_11|sk-ant|AKIAIOSFODNN7|dckr_pat_abc/);
    expect(result.match(/\[redacted\]/g)).toHaveLength(5);
  });

  it('removes private keys, JWTs and URL credentials', () => {
    const key = '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\nabc\n-----END RSA PRIVATE KEY-----';
    expect(redactText(`before\n${key}\nafter`)).toBe('before\n[redacted]\nafter');
    expect(redactText('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk')).toBe(
      '[redacted]',
    );
    expect(redactText('git clone https://deploy:hunter2@example.com/acme/shop.git')).toBe(
      'git clone https://deploy:[redacted]@example.com/acme/shop.git',
    );
  });

  it('removes values of secret-looking assignments but keeps the name', () => {
    expect(redactText('DB_PASSWORD=hunter2')).toBe('DB_PASSWORD=[redacted]');
    expect(redactText('api_key: "abc def"')).toBe('api_key: [redacted]');
    expect(redactText('  token = abc123, other=1')).toBe('  token = [redacted], other=1');
    expect(redactText('{"password": "hunter2", "user": "ci"}')).toBe(
      '{"password": [redacted], "user": "ci"}',
    );
    expect(redactText('Authorization: Bearer abc.def')).toBe('Authorization: Bearer [redacted]');
  });

  it('leaves normal text alone', () => {
    const text = 'Bump lodash from 4.17.0 to 4.17.21 in package.json\nnpm test passed (12 tests)';
    expect(redactText(text)).toBe(text);
    expect(redactText('passwordless login is not supported')).toBe(
      'passwordless login is not supported',
    );
  });
});

describe('redactDeep', () => {
  it('masks string values under secret-looking keys, numbers stay', () => {
    expect(redactDeep({ apiKey: 'abc', password: 'x', token: 'y', maxTokens: 1000 })).toEqual({
      apiKey: '[redacted]',
      password: '[redacted]',
      token: '[redacted]',
      maxTokens: 1000,
    });
  });

  it('keeps the shape and cleans every string', () => {
    const value = {
      id: 1,
      ok: true,
      nested: [{ text: 'TOKEN=abc' }, 'ghs_abcdefghijklmnopqrstuvwxyz0123456789', null],
    };
    expect(redactDeep(value)).toEqual({
      id: 1,
      ok: true,
      nested: [{ text: 'TOKEN=[redacted]' }, '[redacted]', null],
    });
  });
});

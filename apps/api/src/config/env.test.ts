import { describe, expect, it } from 'vitest';
import { loadConfig } from './env';

describe('loadConfig', () => {
  it('applies defaults', () => {
    const config = loadConfig({});
    expect(config.env.OPENFIX_ROLE).toBe('all');
    expect(config.env.PORT).toBe(3000);
    expect(config.env.TRUST_PROXY_HOPS).toBe(0);
    expect(config.cookieSecure).toBe(false);
  });

  it('treats empty values as unset', () => {
    const config = loadConfig({ SECRET_KEY: '', DATABASE_URL: '', LOG_LEVEL: '' });
    expect(config.env.SECRET_KEY).toBeUndefined();
    expect(config.env.DATABASE_URL).toBeUndefined();
    expect(config.env.LOG_LEVEL).toBe('info');
  });

  it('requires a database for split roles', () => {
    expect(() => loadConfig({ OPENFIX_ROLE: 'worker' })).toThrow(/DATABASE_URL/);
    expect(() =>
      loadConfig({ OPENFIX_ROLE: 'api', DATABASE_URL: 'postgres://u:p@db/openfix' }),
    ).not.toThrow();
  });

  it('derives secure cookies and origin from APP_URL', () => {
    const config = loadConfig({ APP_URL: 'https://fix.example.com/some/path' });
    expect(config.cookieSecure).toBe(true);
    expect(config.appOrigin).toBe('https://fix.example.com');
  });

  it('reports invalid values', () => {
    expect(() => loadConfig({ PORT: '70000' })).toThrow(/Invalid environment/);
  });
});

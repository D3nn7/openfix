import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  OPENFIX_ROLE: z.enum(['api', 'worker', 'all']).default('all'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Switches developer mode on regardless of the stored setting (set it on api and worker). */
  OPENFIX_DEVELOPER_MODE: z.stringbool().default(false),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1).optional(),
  DATA_DIR: z.string().min(1).default('./data'),
  SECRET_KEY: z.string().min(1).optional(),
  APP_URL: z.url().default('http://localhost:8080'),
  /** Reverse proxies in front of the API. Only their X-Forwarded-For entries are believed. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  APPRISE_URL: z.url().default('http://apprise:8000'),
  DOCKER_PROXY_HOST: z.string().default('docker-proxy'),
  DOCKER_PROXY_PORT: z.coerce.number().int().default(2375),
  SANDBOX_IMAGE: z.string().default('openfix-sandbox:latest'),
  SANDBOX_NETWORK: z.string().default('openfix-sandbox'),
  GITHUB_API_URL: z.url().default('https://api.github.com'),
  GITHUB_WEB_URL: z.url().default('https://github.com'),
});

export type Env = z.infer<typeof envSchema>;

export interface AppConfig {
  env: Env;
  isProduction: boolean;
  cookieSecure: boolean;
  appOrigin: string;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const parsed = envSchema.safeParse(present);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  const env = parsed.data;
  if (env.OPENFIX_ROLE !== 'all' && !env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required when OPENFIX_ROLE is "api" or "worker"');
  }
  const appUrl = new URL(env.APP_URL);
  return {
    env,
    isProduction: env.NODE_ENV === 'production',
    cookieSecure: appUrl.protocol === 'https:',
    appOrigin: appUrl.origin,
  };
}

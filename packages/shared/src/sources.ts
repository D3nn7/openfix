import { z } from 'zod';
import { isoDateSchema } from './common';

export const SOURCE_TYPES = ['coolify', 'sonarcloud', 'sonarqube'] as const;
export const AVAILABLE_SOURCE_TYPES = ['coolify'] as const;

export const sourceTypeSchema = z.enum(SOURCE_TYPES);
export type SourceType = z.infer<typeof sourceTypeSchema>;

export const SOURCE_TYPE_INFO: Record<SourceType, { label: string; available: boolean }> = {
  coolify: { label: 'Coolify', available: true },
  sonarcloud: { label: 'SonarCloud', available: false },
  sonarqube: { label: 'SonarQube', available: false },
};

export const CHECK_STATUSES = ['ok', 'partial', 'error'] as const;
export const checkStatusSchema = z.enum(CHECK_STATUSES);
export type CheckStatus = z.infer<typeof checkStatusSchema>;

const baseUrlSchema = z
  .url({ protocol: /^https?$/ })
  .max(500)
  .transform((value) => value.replace(/\/+$/, ''));

export const createSourceSchema = z.object({
  type: z.enum(AVAILABLE_SOURCE_TYPES),
  name: z.string().trim().min(1).max(80),
  baseUrl: baseUrlSchema,
  token: z.string().trim().min(1).max(500),
  enabled: z.boolean().default(true),
});
export type CreateSourceInput = z.infer<typeof createSourceSchema>;

export const updateSourceSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    baseUrl: baseUrlSchema,
    token: z.string().trim().min(1).max(500),
    enabled: z.boolean(),
  })
  .partial();
export type UpdateSourceInput = z.infer<typeof updateSourceSchema>;

export const testSourceSchema = z.object({
  type: z.enum(AVAILABLE_SOURCE_TYPES),
  baseUrl: baseUrlSchema,
  token: z.string().trim().min(1).max(500),
});

export const sourceSchema = z.object({
  id: z.string(),
  type: sourceTypeSchema,
  name: z.string(),
  baseUrl: z.string(),
  enabled: z.boolean(),
  hasToken: z.boolean(),
  lastCheckAt: isoDateSchema.nullable(),
  lastCheckStatus: checkStatusSchema.nullable(),
  lastError: z.string().nullable(),
  createdAt: isoDateSchema,
});
export type Source = z.infer<typeof sourceSchema>;

export const sourceTestResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  version: z.string().nullable(),
  resourceCount: z.number().nullable(),
});
export type SourceTestResult = z.infer<typeof sourceTestResultSchema>;

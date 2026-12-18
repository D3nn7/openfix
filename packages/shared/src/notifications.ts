import { z } from 'zod';
import { isoDateSchema } from './common';
import { notificationEventSchema } from './events';

export const appriseUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .regex(/^[a-z][a-z0-9+.-]*:\/\/\S+$/i, 'Expected an Apprise URL such as discord://id/token');

export const createTargetSchema = z.object({
  name: z.string().trim().min(1).max(80),
  urls: z.array(appriseUrlSchema).min(1).max(10),
  events: z.array(notificationEventSchema).max(20),
  enabled: z.boolean().default(true),
});
export type CreateTargetInput = z.infer<typeof createTargetSchema>;

export const updateTargetSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    urls: z.array(appriseUrlSchema).min(1).max(10),
    addUrls: z.array(appriseUrlSchema).max(10),
    removeUrlIndexes: z.array(z.number().int().min(0).max(9)).max(10),
    events: z.array(notificationEventSchema).max(20),
    enabled: z.boolean(),
  })
  .partial();
export type UpdateTargetInput = z.infer<typeof updateTargetSchema>;

export const testUrlsSchema = z.object({
  urls: z.array(appriseUrlSchema).min(1).max(10),
});

export const targetSchema = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  events: z.array(notificationEventSchema),
  urlPreviews: z.array(z.string()),
  createdAt: isoDateSchema,
});
export type NotificationTarget = z.infer<typeof targetSchema>;

export const notificationLogSchema = z.object({
  id: z.number().int(),
  targetId: z.string().nullable(),
  targetName: z.string(),
  event: z.string(),
  title: z.string(),
  status: z.enum(['sent', 'failed']),
  error: z.string().nullable(),
  createdAt: isoDateSchema,
});
export type NotificationLogEntry = z.infer<typeof notificationLogSchema>;

export const deliveryResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
});
export type DeliveryResult = z.infer<typeof deliveryResultSchema>;

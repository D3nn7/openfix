import { z } from 'zod';

export const emailSchema = z
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());

export const passwordSchema = z.string().min(12).max(256);

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(256),
});

export const setupAdminSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: passwordSchema,
});

export const meSchema = z.object({
  id: z.string(),
  email: z.string(),
});
export type Me = z.infer<typeof meSchema>;

export const setupStatusSchema = z.object({
  hasAdmin: z.boolean(),
  completed: z.boolean(),
  steps: z.object({
    admin: z.boolean(),
    source: z.boolean(),
    notifications: z.boolean(),
    llm: z.boolean(),
    github: z.boolean(),
  }),
});
export type SetupStatus = z.infer<typeof setupStatusSchema>;

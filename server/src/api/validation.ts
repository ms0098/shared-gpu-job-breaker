import { z } from 'zod';
import { OUTCOMES, PRIORITIES, VALID_GPUS } from '../domain/types.js';

export const submitJobSchema = z.object({
  team: z.string().trim().min(1).max(64),
  gpus: z
    .number()
    .int()
    .refine((g) => (VALID_GPUS as readonly number[]).includes(g), { message: `gpus must be one of ${VALID_GPUS.join(', ')}` }),
  estimated_minutes: z.number().positive(),
  priority: z.enum(PRIORITIES).default('normal'),
  idempotency_key: z.string().trim().min(1).max(200),
  actual_minutes: z.number().nonnegative().optional(),
  outcome: z.enum(OUTCOMES).optional(),
});

export const completeJobSchema = z.object({ outcome: z.enum(OUTCOMES).default('succeeded') });

export const advanceSchema = z
  .object({ minutes: z.number().positive().max(60 * 24 * 30).optional(), until_idle: z.boolean().optional() })
  .refine((b) => b.minutes !== undefined || b.until_idle, { message: 'give minutes or until_idle' });

export const configPatchSchema = z
  .object({
    isolation_mode: z.enum(['shared', 'isolated']),
    idle_timeout_minutes: z.number().int().min(0).max(24 * 60),
    allow_interruptible: z.boolean(),
  })
  .partial();

export const outageSchema = z.object({ minutes: z.number().positive().max(24 * 60) });

/** Format a zod error as a flat list of "field: message" strings. */
export function describeIssues(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
}

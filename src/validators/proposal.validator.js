import { z } from 'zod';

export const confirmProposalSchema = z
  .object({
    sessionId: z.string().trim().min(1, 'sessionId is required').max(128),
    idempotencyKey: z
      .string()
      .trim()
      .min(1, 'idempotencyKey is required')
      .max(128),
  })
  .strict();

export const cancelProposalSchema = z
  .object({
    sessionId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

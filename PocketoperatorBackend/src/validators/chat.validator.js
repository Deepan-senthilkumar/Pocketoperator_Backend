import { z } from 'zod';

export const chatRequestSchema = z
  .object({
    sessionId: z.string().trim().min(1, 'sessionId is required').max(128),
    message: z.string().trim().min(1, 'message is required').max(1000),
    requestId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

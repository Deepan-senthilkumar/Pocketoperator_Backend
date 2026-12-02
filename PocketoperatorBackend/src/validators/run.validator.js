import { z } from 'zod';

export const deviceActionReportSchema = z
  .object({
    sessionId: z.string().trim().min(1).max(128).optional(),
    actionType: z.literal('open_directions'),
    orderId: z.string().trim().min(1, 'orderId is required').max(128),
    outcome: z.enum([
      'maps_opened',
      'browser_fallback_opened',
      'directions_failed',
    ]),
    details: z.string().trim().max(300).optional().default(''),
  })
  .strict();

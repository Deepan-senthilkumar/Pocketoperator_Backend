import { z } from 'zod';

export const devItemUpdateSchema = z
  .object({
    available: z.boolean().optional(),
    price: z.number().finite().positive().optional(),
  })
  .strict()
  .refine(
    (data) => data.available !== undefined || data.price !== undefined,
    { message: 'At least one of available or price must be provided.' },
  );

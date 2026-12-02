import { z } from 'zod';
import { Type } from '@google/genai';

export const searchMenuArgsSchema = z
  .object({
    dietaryPreference: z.enum(['vegetarian', 'non_vegetarian']),
    maximumBudget: z.number().finite().positive(),
    mealQuery: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const prepareOrderArgsSchema = z
  .object({
    itemId: z.string().trim().min(1),
  })
  .strict();

export const getLastOrderArgsSchema = z.object({}).strict();

export const openDirectionsArgsSchema = z
  .object({
    orderId: z.string().trim().min(1),
  })
  .strict();

export const confirmOrderArgsSchema = z
  .object({
    proposalId: z.string().trim().min(1),
    sessionId: z.string().trim().min(1),
    idempotencyKey: z.string().trim().min(1),
  })
  .strict();

export const GEMINI_FUNCTION_DECLARATIONS = [
  {
    name: 'search_menu',
    description:
      'Search currently available fictional sandbox menu items matching the required dietaryPreference, inclusive maximumBudget in INR, and optional mealQuery. Returns matching items sorted by cheapest price then ascending item ID.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dietaryPreference: {
          type: Type.STRING,
          enum: ['vegetarian', 'non_vegetarian'],
          description: 'Required dietary category: vegetarian or non_vegetarian.',
        },
        maximumBudget: {
          type: Type.NUMBER,
          description: 'Required inclusive maximum budget in INR (positive finite number).',
        },
        mealQuery: {
          type: Type.STRING,
          description:
            'Optional specific dish or meal name requested by the user (e.g., "Veg Rice Bowl", "rice bowl", "Paneer Wrap", "Chicken Rice Bowl", "Veg Mini Meal", "Premium Veg Meal"). Omit when the user asks generally without naming a specific dish.',
        },
      },
      required: ['dietaryPreference', 'maximumBudget'],
    },
  },
  {
    name: 'prepare_order',
    description:
      'Create a pending sandbox pickup proposal (quantity 1) for the cheapest valid matching itemId returned by search_menu. Does not confirm or save an order.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        itemId: {
          type: Type.STRING,
          description: 'Exact catalogue itemId from search_menu results (must be the cheapest valid match).',
        },
      },
      required: ['itemId'],
    },
  },
  {
    name: 'get_last_order',
    description:
      'Retrieve the most recent confirmed sandbox order for the current session.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'open_directions',
    description:
      'Prepare a strictly typed Android Maps directions handoff action using the restaurant coordinates of a confirmed order belonging to this session.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        orderId: {
          type: Type.STRING,
          description: 'Exact orderId of a confirmed sandbox order returned by get_last_order.',
        },
      },
      required: ['orderId'],
    },
  },
];

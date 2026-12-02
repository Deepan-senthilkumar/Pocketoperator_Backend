import { getLastOrderForSession } from '../../services/order.service.js';
import { AppError } from '../../utils/errors.js';
import { getLastOrderArgsSchema } from '../tool-schemas.js';

export const getLastOrderTool = {
  name: 'get_last_order',
  exposedToLlm: true,
  schema: getLastOrderArgsSchema,
  async execute(_args, context) {
    if (context.isChatConfirmationAttempt && context.activePendingProposal) {
      const p = context.activePendingProposal;
      throw new AppError({
        statusCode: 400,
        code: 'EXPLICIT_CONFIRMATION_REQUIRED',
        message: `The user has an unconfirmed pending proposal (${p.itemName}, ${p.total} INR) waiting for explicit UI approval and is trying to confirm via chat. Do NOT claim the order or any earlier order is confirmed. Instruct the user clearly in their language to tap Review & Confirm (or Confirm) on the pending order card below.`,
      });
    }

    const order = await getLastOrderForSession(context.sessionId);
    context.lastOrderChecked = true;
    context.lastOrderResult = order;

    if (!order) {
      return {
        found: false,
        order: null,
        message: 'No confirmed sandbox order exists for this session yet.',
      };
    }

    return {
      found: true,
      order: {
        orderId: order.id,
        itemId: order.itemId,
        itemName: order.itemName,
        restaurantId: order.restaurantId,
        restaurantName: order.restaurantName,
        quantity: order.quantity,
        total: order.total,
        currency: order.currency,
        status: order.status,
        sandbox: order.sandbox,
        latitude: order.latitude,
        longitude: order.longitude,
        confirmedAt: order.confirmedAt,
      },
    };
  },
};

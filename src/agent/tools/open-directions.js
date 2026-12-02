import { Order } from '../../models/index.js';
import { buildDirectionsAction } from '../../services/order.service.js';
import { AppError } from '../../utils/errors.js';
import { openDirectionsArgsSchema } from '../tool-schemas.js';

export const openDirectionsTool = {
  name: 'open_directions',
  exposedToLlm: true,
  schema: openDirectionsArgsSchema,
  async execute(args, context) {
    const order = await Order.findOne({
      orderId: args.orderId,
      sessionId: context.sessionId,
      status: 'sandbox_order_saved',
    }).lean();

    if (!order) {
      throw new AppError({
        statusCode: 404,
        code: 'CONFIRMED_ORDER_NOT_FOUND',
        message: `No confirmed sandbox order "${args.orderId}" exists for this session. Directions require a confirmed order.`,
      });
    }

    const deviceAction = buildDirectionsAction(order);
    context.deviceAction = deviceAction;

    return {
      allowed: true,
      deviceAction,
      note: 'The mobile application executes this Maps handoff action on the Android device.',
    };
  },
};

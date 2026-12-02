import { Order } from '../models/index.js';
import { resolveSessionId } from '../middleware/session-scope.js';
import {
  getRunTraceForSession,
  recordDeviceActionOutcome,
} from '../services/trace.service.js';
import { AppError } from '../utils/errors.js';

export function createRunController() {
  return {
    async getTrace(req, res) {
      const trace = await getRunTraceForSession(req.params.id, req.sessionId);
      res.status(200).json({
        success: true,
        data: { trace },
      });
    },

    async reportDeviceAction(req, res) {
      const sessionId = resolveSessionId(req, { required: true, allowBody: true });
      const { actionType, orderId, outcome, details } = req.validatedBody;

      const order = await Order.findOne({ orderId, sessionId }).lean();
      if (!order) {
        throw new AppError({
          statusCode: 404,
          code: 'CONFIRMED_ORDER_NOT_FOUND',
          message: `Confirmed order "${orderId}" was not found for this session.`,
        });
      }

      const result = await recordDeviceActionOutcome({
        runId: req.params.id,
        sessionId,
        actionType,
        orderId,
        outcome,
        details,
      });

      res.status(200).json({
        success: true,
        data: result,
      });
    },
  };
}

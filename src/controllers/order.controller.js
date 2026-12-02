import {
  getLastOrderForSession,
  listOrdersForSession,
} from '../services/order.service.js';

export function createOrderController() {
  return {
    async list(req, res) {
      const orders = await listOrdersForSession(req.sessionId);
      res.status(200).json({
        success: true,
        data: {
          sessionId: req.sessionId,
          orders,
        },
      });
    },

    async getLast(req, res) {
      const order = await getLastOrderForSession(req.sessionId);
      res.status(200).json({
        success: true,
        data: {
          sessionId: req.sessionId,
          order,
        },
      });
    },
  };
}

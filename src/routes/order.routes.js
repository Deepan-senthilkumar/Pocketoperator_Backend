import { Router } from 'express';
import { createOrderController } from '../controllers/order.controller.js';
import { requireSessionHeader } from '../middleware/session-scope.js';

export function createOrderRouter() {
  const router = Router();
  const controller = createOrderController();

  router.get('/', requireSessionHeader, controller.list);
  router.get('/last', requireSessionHeader, controller.getLast);

  return router;
}

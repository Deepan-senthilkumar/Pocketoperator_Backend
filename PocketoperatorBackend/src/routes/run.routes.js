import { Router } from 'express';
import { createRunController } from '../controllers/run.controller.js';
import { requireSessionHeader } from '../middleware/session-scope.js';
import { validateBody } from '../middleware/validate.js';
import { deviceActionReportSchema } from '../validators/run.validator.js';

export function createRunRouter() {
  const router = Router();
  const controller = createRunController();

  router.get('/:id', requireSessionHeader, controller.getTrace);
  router.post(
    '/:id/device-actions',
    validateBody(deviceActionReportSchema),
    controller.reportDeviceAction,
  );

  return router;
}

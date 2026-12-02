import { Router } from 'express';
import { createProposalController } from '../controllers/proposal.controller.js';
import { requireSessionHeader } from '../middleware/session-scope.js';
import { validateBody } from '../middleware/validate.js';
import {
  cancelProposalSchema,
  confirmProposalSchema,
} from '../validators/proposal.validator.js';

export function createProposalRouter() {
  const router = Router();
  const controller = createProposalController();

  router.get('/:id', requireSessionHeader, controller.getById);
  router.post('/:id/confirm', validateBody(confirmProposalSchema), controller.confirm);
  router.post('/:id/cancel', validateBody(cancelProposalSchema), controller.cancel);

  return router;
}

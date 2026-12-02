import { Router } from 'express';
import { createAgentController } from '../controllers/agent.controller.js';
import { validateBody } from '../middleware/validate.js';
import { chatRequestSchema } from '../validators/chat.validator.js';

export function createAgentRouter({ config, providerOverride = null }) {
  const router = Router();
  router.post(
    '/chat',
    validateBody(chatRequestSchema),
    createAgentController({ config, providerOverride }),
  );
  return router;
}

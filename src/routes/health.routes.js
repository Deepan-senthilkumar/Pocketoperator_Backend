import { Router } from 'express';
import { createHealthController } from '../controllers/health.controller.js';

export function createHealthRouter({ config }) {
  const router = Router();
  router.get('/', createHealthController({ config }));
  return router;
}

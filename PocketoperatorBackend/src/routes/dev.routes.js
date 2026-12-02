import { Router } from 'express';
import { createDevController } from '../controllers/dev.controller.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';
import { devItemUpdateSchema } from '../validators/dev.validator.js';

export function createDevRouter({ config }) {
  const router = Router();
  const controller = createDevController({ config });

  router.use((_req, _res, next) => {
    if (!config.enableDevRoutes || config.nodeEnv === 'production') {
      return next(
        new AppError({
          statusCode: 404,
          code: 'DEV_ROUTES_DISABLED',
          message: 'Development evaluation routes are disabled.',
        }),
      );
    }
    return next();
  });

  router.patch('/items/:id', validateBody(devItemUpdateSchema), controller.updateItem);
  router.post('/reset', controller.reset);

  return router;
}

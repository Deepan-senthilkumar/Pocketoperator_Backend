import { AppError } from '../utils/errors.js';

export function validateBody(schema) {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return next(
        new AppError({
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          message: 'Request body validation failed.',
          retryable: false,
          details: {
            issues: parsed.error.issues.map((issue) => ({
              path: issue.path.join('.'),
              message: issue.message,
            })),
          },
        }),
      );
    }
    req.validatedBody = parsed.data;
    return next();
  };
}

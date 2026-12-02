import { AppError, isAppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

export function notFoundHandler(req, _res, next) {
  next(
    new AppError({
      statusCode: 404,
      code: 'ROUTE_NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} does not exist.`,
      retryable: false,
    }),
  );
}

export function errorHandler(err, req, res, _next) {
  let appError;

  if (isAppError(err)) {
    appError = err;
  } else if (err?.type === 'entity.parse.failed') {
    appError = new AppError({
      statusCode: 400,
      code: 'INVALID_JSON',
      message: 'Request body contains malformed JSON.',
      retryable: false,
    });
  } else if (err?.type === 'entity.too.large' || err?.status === 413) {
    appError = new AppError({
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request payload exceeds the maximum allowed size.',
      retryable: false,
    });
  } else if (err?.name === 'ValidationError') {
    appError = new AppError({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: err.message || 'Database validation failed.',
      retryable: false,
    });
  } else {
    appError = new AppError({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred.',
      retryable: false,
    });
    logger.error('http.unhandled_error', {
      method: req.method,
      path: req.originalUrl,
      errorName: err?.name,
      errorMessage: err?.message,
    });
  }

  res.status(appError.statusCode).json({
    success: false,
    error: {
      code: appError.code,
      message: appError.message,
      retryable: Boolean(appError.retryable),
      details: appError.details ?? {},
    },
  });
}

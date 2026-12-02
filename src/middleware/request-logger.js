import { logger } from '../utils/logger.js';

export function requestLogger(req, res, next) {
  const startMs = Date.now();
  res.on('finish', () => {
    logger.info('http.request', {
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs: Date.now() - startMs,
    });
  });
  next();
}

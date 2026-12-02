import { AppError } from '../utils/errors.js';

/**
 * Extracts and validates the prototype session scope from X-Session-Id header
 * (and optional body sessionId when applicable).
 */
export function resolveSessionId(req, { required = true, allowBody = false } = {}) {
  const headerRaw = req.get('x-session-id');
  const headerSessionId = typeof headerRaw === 'string' ? headerRaw.trim() : '';
  const bodySessionId =
    allowBody && typeof req.body?.sessionId === 'string'
      ? req.body.sessionId.trim()
      : '';

  if (headerSessionId && bodySessionId && headerSessionId !== bodySessionId) {
    throw new AppError({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'X-Session-Id header does not match body sessionId.',
    });
  }

  const resolved = bodySessionId || headerSessionId;
  if (required && !resolved) {
    throw new AppError({
      statusCode: 400,
      code: 'SESSION_ID_REQUIRED',
      message: 'Session scope is required via the X-Session-Id header.',
    });
  }

  return resolved || null;
}

export function requireSessionHeader(req, _res, next) {
  try {
    req.sessionId = resolveSessionId(req, { required: true, allowBody: false });
    next();
  } catch (err) {
    next(err);
  }
}

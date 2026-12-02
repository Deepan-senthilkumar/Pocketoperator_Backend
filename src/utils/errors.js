export class AppError extends Error {
  /**
   * Structured application error converted into the standard REST error payload.
   */
  constructor({
    statusCode = 500,
    code = 'INTERNAL_ERROR',
    message = 'An unexpected error occurred.',
    retryable = false,
    details = {},
    cause = undefined,
  }) {
    super(message, cause ? { cause } : undefined);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }
}

export function isAppError(err) {
  return err instanceof AppError || (err && err.name === 'AppError' && typeof err.code === 'string');
}

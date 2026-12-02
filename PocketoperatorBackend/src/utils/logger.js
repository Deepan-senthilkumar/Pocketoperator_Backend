import { redactSecrets } from './sanitize.js';

function shouldLog() {
  return process.env.LOG_SILENT !== 'true' && process.env.NODE_ENV !== 'test';
}

function formatEntry(level, event, meta = {}) {
  return JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...redactSecrets(meta),
  });
}

export const logger = {
  info(event, meta = {}) {
    if (shouldLog()) {
      console.log(formatEntry('info', event, meta));
    }
  },
  warn(event, meta = {}) {
    if (shouldLog()) {
      console.warn(formatEntry('warn', event, meta));
    }
  },
  error(event, meta = {}) {
    if (process.env.LOG_SILENT !== 'true') {
      console.error(formatEntry('error', event, meta));
    }
  },
};

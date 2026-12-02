const SECRET_KEY_PATTERN = /(api[_-]?key|token|secret|password|authorization|gemini[_-]?api[_-]?key|mongodb[_-]?uri)/i;
const MONGO_URI_CREDS_PATTERN = /(mongodb(?:\+srv)?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi;

export function redactSecrets(value, depth = 0) {
  if (depth > 8 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return value.replace(MONGO_URI_CREDS_PATTERN, '$1[REDACTED]:[REDACTED]@');
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (value instanceof Date) {
      return value.toISOString();
    }
    const sanitized = {};
    for (const [key, val] of Object.entries(value)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = redactSecrets(val, depth + 1);
      }
    }
    return sanitized;
  }
  return value;
}

export function truncateText(value, maxLength = 300) {
  if (typeof value !== 'string') {
    return '';
  }
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(0, maxLength - 3))}...`;
}

/**
 * Normalizes untrusted catalogue strings so control characters cannot break formatting.
 */
export function sanitizeCatalogText(value, maxLength = 240) {
  if (typeof value !== 'string') {
    return '';
  }
  const withoutControls = value.replace(/[\u0000-\u001F\u007F]/g, ' ');
  return truncateText(withoutControls, maxLength);
}

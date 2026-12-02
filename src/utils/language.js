const TAMIL_SCRIPT_RE = /[\u0B80-\u0BFF]/;
const TANGLISH_WORD_RE =
  /\b(sapadu|saiva|asaiva|unavu|venum|vena|kulla|kula|rooba|ruba|pannu|pannunga|seri|kaatu|kaatunga|vazhi|enaku|enakku|unga|ungal|illa|iruku|irukku|irukka|enna|vera|podhu|epdi|evlo|eppadi|kidaichirukku|kidaikuma|parunga|kandippa|illaama|nalla|saapadu|thanga|sollunga|venuma|order\s+pannu|route\s+kaatu)\b/i;

const NEUTRAL_FOLLOWUP_RE =
  /^(?:yes|ok|okay|sure|fine|yep|yeah|no|nope|confirm|cancel|₹?\s*\d+(?:\.\d+)?(?:\s*(?:inr|rs\.?|rupees?))?)[.!?\s]*$/i;

/**
 * Lightweight deterministic language detector for English, Tamil script, and Tanglish.
 */
export function detectUserLanguage(text, fallback = 'en') {
  const value = typeof text === 'string' ? text.trim() : '';
  if (!value) return fallback;
  if (TAMIL_SCRIPT_RE.test(value)) return 'ta';
  if (TANGLISH_WORD_RE.test(value)) return 'tanglish';
  if (NEUTRAL_FOLLOWUP_RE.test(value)) return fallback;
  return 'en';
}

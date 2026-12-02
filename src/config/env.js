import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';
import { AppError } from '../utils/errors.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

let dotenvLoaded = false;

function ensureDotenvLoaded() {
  if (!dotenvLoaded && process.env.SKIP_DOTENV !== 'true') {
    dotenv.config({
      path: path.join(PROJECT_ROOT, '.env'),
      quiet: true,
    });
    dotenvLoaded = true;
  }
}

const booleanStringSchema = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    if (typeof val !== 'string' || val.trim() === '') return undefined;
    const normalized = val.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
    throw new Error(`Invalid boolean environment value: "${val}"`);
  });

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  MONGODB_URI: z
    .string()
    .trim()
    .min(1, 'MONGODB_URI must not be empty')
    .default('mongodb://127.0.0.1:27017/pocket_operator?replicaSet=rs0'),
  LLM_PROVIDER: z.enum(['mock', 'gemini']).default('mock'),
  GEMINI_API_KEY: z.string().trim().optional().default(''),
  GEMINI_MODEL: z.string().trim().optional().default(''),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(100).max(120000).default(20000),
  AGENT_TIMEOUT_MS: z.coerce.number().int().min(200).max(300000).default(60000),
  MAX_AGENT_STEPS: z.coerce.number().int().min(1).max(20).default(6),
  ENABLE_DEV_ROUTES: booleanStringSchema,
  JSON_BODY_LIMIT: z.string().trim().min(1).default('100kb'),
  CATALOG_PATH: z.string().trim().optional(),
});

export function validateProviderCredentials(config) {
  if (config.llmProvider === 'gemini') {
    const missing = [];
    if (!config.geminiApiKey) {
      missing.push('GEMINI_API_KEY');
    }
    if (!config.geminiModel) {
      missing.push('GEMINI_MODEL');
    }
    if (missing.length > 0) {
      throw new AppError({
        statusCode: 500,
        code: 'LLM_CONFIG_ERROR',
        message: `Gemini provider is enabled (LLM_PROVIDER=gemini), but required environment variables are missing: ${missing.join(', ')}.`,
        retryable: false,
        details: { missing },
      });
    }
  }
}

export function loadConfig(overrides = {}, { validateGemini = false } = {}) {
  ensureDotenvLoaded();

  const merged = {
    ...process.env,
    ...overrides,
  };

  const parsed = envSchema.safeParse(merged);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }));
    throw new AppError({
      statusCode: 500,
      code: 'CONFIG_ERROR',
      message: 'Invalid backend environment configuration.',
      retryable: false,
      details: { issues: details },
    });
  }

  const raw = parsed.data;
  const devFlag = raw.ENABLE_DEV_ROUTES ?? raw.NODE_ENV !== 'production';
  const devRoutesEnabled = raw.NODE_ENV !== 'production' && devFlag === true;

  const config = {
    port: raw.PORT,
    nodeEnv: raw.NODE_ENV,
    mongodbUri: raw.MONGODB_URI,
    llmProvider: raw.LLM_PROVIDER,
    geminiApiKey: raw.GEMINI_API_KEY,
    geminiModel: raw.GEMINI_MODEL,
    llmTimeoutMs: raw.LLM_TIMEOUT_MS,
    agentTimeoutMs: raw.AGENT_TIMEOUT_MS,
    maxAgentSteps: raw.MAX_AGENT_STEPS,
    enableDevRoutes: devRoutesEnabled,
    jsonBodyLimit: raw.JSON_BODY_LIMIT,
    catalogPath: raw.CATALOG_PATH
      ? path.resolve(PROJECT_ROOT, raw.CATALOG_PATH)
      : path.join(PROJECT_ROOT, 'data', 'catalog.json'),
  };

  if (validateGemini) {
    validateProviderCredentials(config);
  }

  return config;
}

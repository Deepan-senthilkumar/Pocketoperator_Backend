import { searchMenuTool } from './tools/search-menu.js';
import { prepareOrderTool } from './tools/prepare-order.js';
import { confirmOrderTool } from './tools/confirm-order.js';
import { getLastOrderTool } from './tools/get-last-order.js';
import { openDirectionsTool } from './tools/open-directions.js';
import { GEMINI_FUNCTION_DECLARATIONS } from './tool-schemas.js';
import { appendToolLog } from '../services/trace.service.js';
import { isAppError } from '../utils/errors.js';

const ALL_TOOLS = new Map([
  [searchMenuTool.name, searchMenuTool],
  [prepareOrderTool.name, prepareOrderTool],
  [confirmOrderTool.name, confirmOrderTool],
  [getLastOrderTool.name, getLastOrderTool],
  [openDirectionsTool.name, openDirectionsTool],
]);

export const LLM_ALLOWED_TOOL_NAMES = Array.from(ALL_TOOLS.values())
  .filter((tool) => tool.exposedToLlm)
  .map((tool) => tool.name);

export function getExposedGeminiDeclarations() {
  return GEMINI_FUNCTION_DECLARATIONS.filter((decl) =>
    LLM_ALLOWED_TOOL_NAMES.includes(decl.name),
  );
}

/**
 * Validates tool allowlist membership and Zod argument schema, executes the tool,
 * and records an immutable ToolLog entry regardless of success or rejection.
 */
export async function validateAndExecuteAgentTool({
  toolName,
  rawArgs,
  context,
  sequence,
}) {
  const startedAtMs = Date.now();
  const normalizedArgs =
    rawArgs === undefined || rawArgs === null ? {} : rawArgs;

  const tool = ALL_TOOLS.get(toolName);
  if (!tool) {
    const durationMs = Date.now() - startedAtMs;
    const outcome = {
      error: `Unknown tool "${String(toolName)}". Allowed tools: ${LLM_ALLOWED_TOOL_NAMES.join(', ')}.`,
    };
    await appendToolLog({
      runId: context.runId,
      sessionId: context.sessionId,
      sequence,
      toolName: String(toolName || 'unknown'),
      validatedArgs: { rejectedRawArgs: normalizedArgs },
      sanitizedOutcome: outcome,
      status: 'rejected',
      durationMs,
      errorCode: 'UNKNOWN_TOOL',
    });
    return {
      ok: false,
      status: 'rejected',
      errorCode: 'UNKNOWN_TOOL',
      errorMessage: outcome.error,
      output: outcome,
    };
  }

  if (!tool.exposedToLlm) {
    const durationMs = Date.now() - startedAtMs;
    const outcome = {
      error: `Tool "${toolName}" is privileged and cannot be executed by the LLM agent.`,
    };
    await appendToolLog({
      runId: context.runId,
      sessionId: context.sessionId,
      sequence,
      toolName,
      validatedArgs: { rejectedRawArgs: normalizedArgs },
      sanitizedOutcome: outcome,
      status: 'rejected',
      durationMs,
      errorCode: 'PRIVILEGED_TOOL_FORBIDDEN',
    });
    return {
      ok: false,
      status: 'rejected',
      errorCode: 'PRIVILEGED_TOOL_FORBIDDEN',
      errorMessage: outcome.error,
      output: outcome,
    };
  }

  const parsed = tool.schema.safeParse(normalizedArgs);
  if (!parsed.success) {
    const durationMs = Date.now() - startedAtMs;
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    const outcome = {
      error: `Invalid arguments for tool "${toolName}".`,
      issues,
    };
    await appendToolLog({
      runId: context.runId,
      sessionId: context.sessionId,
      sequence,
      toolName,
      validatedArgs: { rejectedRawArgs: normalizedArgs },
      sanitizedOutcome: outcome,
      status: 'rejected',
      durationMs,
      errorCode: 'INVALID_TOOL_ARGS',
    });
    return {
      ok: false,
      status: 'rejected',
      errorCode: 'INVALID_TOOL_ARGS',
      errorMessage: outcome.error,
      output: outcome,
    };
  }

  try {
    const result = await tool.execute(parsed.data, context);
    const durationMs = Date.now() - startedAtMs;
    await appendToolLog({
      runId: context.runId,
      sessionId: context.sessionId,
      sequence,
      toolName,
      validatedArgs: parsed.data,
      sanitizedOutcome: result,
      status: 'success',
      durationMs,
    });
    return {
      ok: true,
      status: 'success',
      errorCode: null,
      output: result,
    };
  } catch (err) {
    const durationMs = Date.now() - startedAtMs;
    const errorCode = isAppError(err) ? err.code : 'TOOL_EXECUTION_ERROR';
    const errorMessage = err?.message || 'Tool execution failed.';
    const outcome = {
      error: errorMessage,
      code: errorCode,
      ...(isAppError(err) && err.details ? { details: err.details } : {}),
    };
    await appendToolLog({
      runId: context.runId,
      sessionId: context.sessionId,
      sequence,
      toolName,
      validatedArgs: parsed.data,
      sanitizedOutcome: outcome,
      status: 'error',
      durationMs,
      errorCode,
    });
    return {
      ok: false,
      status: 'error',
      errorCode,
      errorMessage,
      output: outcome,
    };
  }
}

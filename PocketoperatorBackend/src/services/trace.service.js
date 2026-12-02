import { AgentRun, ToolLog } from '../models/index.js';
import { AppError } from '../utils/errors.js';
import { redactSecrets, truncateText } from '../utils/sanitize.js';

export async function createRunRecord({
  runId,
  sessionId,
  requestId,
  userMessage,
  provider,
  model,
  isMock,
}) {
  const now = new Date();
  const run = await AgentRun.create({
    runId,
    sessionId,
    requestId,
    userMessage: truncateText(userMessage, 500),
    provider,
    model,
    isMock: Boolean(isMock),
    status: 'received',
    stateTransitions: [
      {
        from: null,
        to: 'received',
        reason: 'Request received by orchestrator',
        at: now,
      },
    ],
    startedAt: now,
  });
  return run.toObject();
}

export async function recordStateTransition(runId, from, to, reason = '') {
  await AgentRun.updateOne(
    { runId },
    {
      $set: { status: to },
      $push: {
        stateTransitions: {
          from,
          to,
          reason: truncateText(reason, 200),
          at: new Date(),
        },
      },
    },
  );
}

export async function appendToolLog({
  runId,
  sessionId,
  sequence,
  toolName,
  validatedArgs,
  sanitizedOutcome,
  status,
  durationMs,
  errorCode = null,
}) {
  const doc = await ToolLog.create({
    runId,
    sessionId,
    sequence,
    toolName,
    validatedArgs: redactSecrets(validatedArgs ?? {}),
    sanitizedOutcome: redactSecrets(sanitizedOutcome ?? {}),
    status,
    durationMs: Math.max(0, Math.round(durationMs)),
    errorCode,
  });
  return doc.toObject();
}

export async function finalizeRunRecord({
  runId,
  status,
  stepCount,
  responseType,
  decisionSummary,
  startedAt,
  tokenUsage = null,
  errorMetadata = null,
}) {
  const completedAt = new Date();
  const durationMs = Math.max(0, completedAt.getTime() - new Date(startedAt).getTime());

  await AgentRun.updateOne(
    { runId },
    {
      $set: {
        status,
        stepCount,
        responseType,
        decisionSummary: truncateText(decisionSummary || '', 300),
        completedAt,
        durationMs,
        tokenUsage: tokenUsage
          ? {
              promptTokens: tokenUsage.promptTokens ?? null,
              completionTokens: tokenUsage.completionTokens ?? null,
              totalTokens: tokenUsage.totalTokens ?? null,
            }
          : { promptTokens: null, completionTokens: null, totalTokens: null },
        errorMetadata: errorMetadata
          ? {
              code: errorMetadata.code ?? null,
              message: truncateText(errorMetadata.message ?? '', 300),
              retryable: Boolean(errorMetadata.retryable),
            }
          : { code: null, message: null, retryable: null },
      },
    },
  );
}

export async function getRunTraceForSession(runId, sessionId) {
  const run = await AgentRun.findOne({ runId }).lean();
  if (!run) {
    throw new AppError({
      statusCode: 404,
      code: 'RUN_NOT_FOUND',
      message: `Agent run "${runId}" was not found.`,
    });
  }
  if (sessionId && run.sessionId !== sessionId) {
    throw new AppError({
      statusCode: 403,
      code: 'SESSION_MISMATCH',
      message: 'Agent run does not belong to the specified session.',
    });
  }

  const toolLogs = await ToolLog.find({ runId }).sort({ sequence: 1 }).lean();

  return {
    runId: run.runId,
    sessionId: run.sessionId,
    requestId: run.requestId,
    userMessage: run.userMessage,
    provider: run.provider,
    model: run.model,
    isMock: run.isMock,
    status: run.status,
    responseType: run.responseType,
    decisionSummary: run.decisionSummary,
    stepCount: run.stepCount,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    durationMs: run.durationMs,
    tokenUsage: run.tokenUsage,
    errorMetadata: run.errorMetadata,
    stateTransitions: run.stateTransitions,
    toolLogs: toolLogs.map((log) => ({
      sequence: log.sequence,
      toolName: log.toolName,
      validatedArgs: log.validatedArgs,
      sanitizedOutcome: log.sanitizedOutcome,
      status: log.status,
      durationMs: log.durationMs,
      errorCode: log.errorCode,
      createdAt: log.createdAt,
    })),
    deviceActions: run.deviceActions || [],
  };
}

export async function recordDeviceActionOutcome({
  runId,
  sessionId,
  actionType,
  orderId,
  outcome,
  details = '',
}) {
  const run = await AgentRun.findOne({ runId });
  if (!run) {
    throw new AppError({
      statusCode: 404,
      code: 'RUN_NOT_FOUND',
      message: `Agent run "${runId}" was not found.`,
    });
  }
  if (run.sessionId !== sessionId) {
    throw new AppError({
      statusCode: 403,
      code: 'SESSION_MISMATCH',
      message: 'Agent run does not belong to the specified session.',
    });
  }

  const entry = {
    actionType,
    orderId,
    outcome,
    details: truncateText(details, 300),
    reportedAt: new Date(),
  };

  run.deviceActions.push(entry);
  await run.save();

  return {
    runId: run.runId,
    sessionId: run.sessionId,
    recordedAction: entry,
  };
}

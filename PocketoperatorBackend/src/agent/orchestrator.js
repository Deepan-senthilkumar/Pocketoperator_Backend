import { Proposal, Session } from '../models/index.js';
import { validateProviderCredentials } from '../config/env.js';
import { AppError, isAppError } from '../utils/errors.js';
import { createId } from '../utils/ids.js';
import { detectUserLanguage } from '../utils/language.js';
import { truncateText } from '../utils/sanitize.js';
import {
  createRunRecord,
  finalizeRunRecord,
  recordStateTransition,
} from '../services/trace.service.js';
import { AGENT_STATES, AgentStateMachine } from './state-machine.js';
import { SYSTEM_PROMPT } from './system-prompt.js';
import {
  LLM_ALLOWED_TOOL_NAMES,
  validateAndExecuteAgentTool,
} from './tool-registry.js';
import {
  MockLlmProvider,
  detectDirectionsRequested,
  detectUnsupportedRequest,
  extractBudget,
  extractDietaryPreference,
} from './providers/mock.provider.js';
import { GeminiLlmProvider } from './providers/gemini.provider.js';

export function createLlmProvider(config) {
  if (config.llmProvider === 'mock') {
    return new MockLlmProvider();
  }
  if (config.llmProvider === 'gemini') {
    validateProviderCredentials(config);
    return new GeminiLlmProvider({
      apiKey: config.geminiApiKey,
      model: config.geminiModel,
    });
  }
  throw new AppError({
    statusCode: 500,
    code: 'LLM_CONFIG_ERROR',
    message: `Unsupported LLM_PROVIDER "${config.llmProvider}".`,
  });
}

function accumulateUsage(total, stepUsage) {
  if (!stepUsage) return total;
  const base = total || { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  return {
    promptTokens: base.promptTokens + (stepUsage.promptTokens || 0),
    completionTokens: base.completionTokens + (stepUsage.completionTokens || 0),
    totalTokens: base.totalTokens + (stepUsage.totalTokens || 0),
  };
}

function classifyFinalResponse({
  runContext,
  providerStep,
  userMessage,
  session,
}) {
  if (runContext.preparedProposal) {
    return {
      responseType: 'proposal',
      targetState: AGENT_STATES.AWAITING_APPROVAL,
      summary: `Prepared pending proposal ${runContext.preparedProposal.id} for ${runContext.preparedProposal.itemName} (${runContext.preparedProposal.total} INR).`,
    };
  }

  if (runContext.deviceAction) {
    return {
      responseType: 'directions',
      targetState: AGENT_STATES.COMPLETED,
      summary: `Prepared open_directions device action for confirmed order ${runContext.deviceAction.orderId}.`,
    };
  }

  if (runContext.clarificationNeeded) {
    return {
      responseType: 'clarification',
      targetState: AGENT_STATES.AWAITING_CLARIFICATION,
      summary: 'Requested missing dietary preference or maximum budget.',
    };
  }

  if (
    runContext.hasSearchedMenu &&
    Array.isArray(runContext.lastSearchResults) &&
    runContext.lastSearchResults.length === 0
  ) {
    return {
      responseType: 'no_match',
      targetState: AGENT_STATES.COMPLETED,
      summary: `Menu search returned 0 available matching items for ${runContext.searchConstraints.dietaryPreference} within ${runContext.searchConstraints.maximumBudget} INR.`,
    };
  }

  const hint = providerStep.responseTypeHint;
  if (hint === 'unsupported' || detectUnsupportedRequest(userMessage)) {
    return {
      responseType: 'unsupported',
      targetState: AGENT_STATES.COMPLETED,
      summary: 'Explained sandbox limitations for unsupported request.',
    };
  }

  if (hint === 'clarification') {
    return {
      responseType: 'clarification',
      targetState: AGENT_STATES.AWAITING_CLARIFICATION,
      summary: 'Requested missing dietary preference or maximum budget.',
    };
  }

  // Heuristic for real Gemini provider when it asks a clarifying question without searching
  if (!runContext.hasSearchedMenu && !runContext.lastOrderChecked) {
    const text = (providerStep.text || '').toLowerCase();
    const looksLikeClarification =
      text.includes('?') ||
      /\b(vegetarian|non-vegetarian|dietary|budget|how much|maximum)\b/i.test(text);
    const hasCompleteSessionConstraints =
      session.conversationState === 'awaiting_clarification' &&
      session.dietaryPreference &&
      session.maximumBudget;

    if (looksLikeClarification && !hasCompleteSessionConstraints) {
      return {
        responseType: 'clarification',
        targetState: AGENT_STATES.AWAITING_CLARIFICATION,
        summary: 'Requested missing dietary preference or maximum budget.',
      };
    }
  }

  return {
    responseType: 'message',
    targetState: AGENT_STATES.COMPLETED,
    summary: truncateText(providerStep.text || 'Completed request.', 180),
  };
}

const CHAT_CONFIRM_INTENT_RE =
  /^(?:ok|okay|yes|sure|confirm|approve|seri|aama|ஆமாம்)[.!?\s]*$|\b(confirm\s+(?:my|the|this)?\s*order|place\s+(?:my|the|this)?\s*order|approve\s+(?:my|the|this)?\s*order|confirm\s+it|order\s+it|order\s+pannu|confirm\s+pannu|ok\s+order)\b|ஆர்டர்\s*செய்|உறுதிப்படுத்த/i;
const LAST_ORDER_OR_DIR_RE =
  /\b(last\s+order|previous\s+order|recent\s+order|latest\s+order|directions?|maps?|route|navigate|kadasi|vazhi|kaatu)\b|கடைசி|வழி/i;

function looksLikeChatConfirmationAttempt(message) {
  const text = (message || '').trim();
  if (!text) return false;
  if (LAST_ORDER_OR_DIR_RE.test(text)) return false;
  if (extractBudget(text, false).value !== null) return false;
  if (extractDietaryPreference(text) !== null) return false;
  return CHAT_CONFIRM_INTENT_RE.test(text);
}

function buildInitialMessages(session, userMessage, { isMock = false } = {}) {
  const hasHistory = Array.isArray(session.recentTurns) && session.recentTurns.length > 0;
  const shouldIncludeHistory =
    hasHistory &&
    (!isMock || session.conversationState === 'awaiting_clarification');

  if (shouldIncludeHistory) {
    const history = session.recentTurns.map((turn) => ({
      role: turn.role === 'assistant' ? 'model' : 'user',
      text: turn.content,
    }));
    history.push({ role: 'user', text: userMessage });
    return history;
  }
  return [{ role: 'user', text: userMessage }];
}

async function persistSessionClarificationConstraints(session, userMessage, responseType) {
  const isClarificationFlow = session.conversationState === 'awaiting_clarification';
  const msgDiet = extractDietaryPreference(userMessage);
  const msgBudget = extractBudget(userMessage, isClarificationFlow).value;

  if (responseType === 'clarification') {
    const nextDiet = msgDiet ?? (isClarificationFlow ? session.dietaryPreference : null);
    const nextBudget = msgBudget ?? (isClarificationFlow ? session.maximumBudget : null);
    const existingTurns = isClarificationFlow ? session.recentTurns || [] : [];
    return {
      dietaryPreference: nextDiet,
      maximumBudget: nextBudget,
      recentTurns: existingTurns,
    };
  }

  return {
    dietaryPreference: session.dietaryPreference,
    maximumBudget: session.maximumBudget,
    recentTurns: [],
  };
}

/**
 * Executes one bounded agent chat turn with strict Zod validation, state-machine
 * enforcement, timeouts, step limits, and persistent AgentRun / ToolLog traces.
 */
export async function runAgentChat({
  sessionId,
  message,
  requestId = createId('req'),
  config,
  providerOverride = null,
}) {
  const provider = providerOverride || createLlmProvider(config);
  const runId = createId('run');
  const startedAt = new Date();
  const stateMachine = new AgentStateMachine(AGENT_STATES.RECEIVED);

  const session = await Session.findOneAndUpdate(
    { sessionId },
    {
      $setOnInsert: {
        sessionId,
        conversationState: 'idle',
      },
      $set: {
        lastRunId: runId,
        lastUserMessage: truncateText(message, 500),
      },
      $inc: { turnCount: 1 },
    },
    { upsert: true, returnDocument: 'after' },
  );

  await createRunRecord({
    runId,
    sessionId,
    requestId,
    userMessage: message,
    provider: provider.provider,
    model: provider.model,
    isMock: provider.isMock,
  });

  const priorUserText =
    Array.isArray(session.recentTurns) && session.recentTurns.length > 0
      ? session.recentTurns
          .filter((turn) => turn.role === 'user')
          .map((turn) => turn.content)
          .join(' ')
      : '';
  const activeUserText = `${priorUserText} ${message}`.trim();
  const hasExplicitDiet =
    Boolean(session.dietaryPreference) ||
    extractDietaryPreference(activeUserText) !== null;
  const hasExplicitBudget =
    Boolean(session.maximumBudget) ||
    extractBudget(activeUserText, Boolean(priorUserText)).value !== null ||
    /\d+|நூறு|இருநூறு|முந்நூறு|நானூறு|ஐந்நூறு|ஆயிரம்/i.test(activeUserText);

  const activePendingProposal = session.activeProposalId
    ? await Proposal.findOne({
        proposalId: session.activeProposalId,
        sessionId,
        status: 'pending',
      }).lean()
    : null;
  const hasOpenAlternativeOrClarifyTurn =
    Array.isArray(session.recentTurns) && session.recentTurns.length > 0;
  const isExplicitConfirmPhrase =
    /\b(confirm|place\s+(?:my|the|this)?\s*order|approve|order\s+pannu|confirm\s+pannu)\b|ஆர்டர்\s*செய்|உறுதிப்படுத்த/i.test(
      message,
    );
  const isChatConfirmationAttempt =
    !provider.isMock &&
    Boolean(activePendingProposal) &&
    looksLikeChatConfirmationAttempt(message) &&
    (!hasOpenAlternativeOrClarifyTurn || isExplicitConfirmPhrase);

  const runContext = {
    runId,
    sessionId,
    directionsRequested: detectDirectionsRequested(message),
    enforceUserConstraints: !provider.isMock,
    hasExplicitDiet,
    hasExplicitBudget,
    unsupportedReason: !provider.isMock ? detectUnsupportedRequest(message) : null,
    activePendingProposal,
    isChatConfirmationAttempt,
    clarificationNeeded: false,
    hasSearchedMenu: false,
    searchConstraints: null,
    lastSearchResults: null,
    preparedProposal: null,
    lastOrderChecked: false,
    lastOrderResult: null,
    deviceAction: null,
  };

  const targetLang = detectUserLanguage(message, session?.preferredLanguage || 'en');
  const languageDirective =
    targetLang === 'ta'
      ? 'CURRENT TURN LANGUAGE: Tamil (reply in casual Tamil script only; do NOT reply in English prose).'
      : targetLang === 'tanglish'
        ? 'CURRENT TURN LANGUAGE: Tanglish (reply in casual Tamil written in English letters only; do NOT use Tamil script).'
        : 'CURRENT TURN LANGUAGE: English (reply strictly in natural English only, even if earlier conversation turns used Tamil or Tanglish).';
  const pendingProposalDirective = isChatConfirmationAttempt
    ? `\nACTIVE PENDING PROPOSAL: Proposal ${activePendingProposal.proposalId} for "${activePendingProposal.itemName}" (₹${activePendingProposal.total}) is PENDING explicit UI approval and has NOT been confirmed or saved yet. Do NOT call get_last_order or search_menu, and do NOT claim any order is already confirmed. Tell the user clearly in their language to tap Review & Confirm (or Confirm) on the card below.`
    : '';
  const systemInstructionForTurn = `${SYSTEM_PROMPT}\n\n${languageDirective}${pendingProposalDirective}`;

  const messages = buildInitialMessages(session, message, {
    isMock: Boolean(provider.isMock),
  });
  const agentAbortController = new AbortController();
  const agentDeadlineMs = startedAt.getTime() + config.agentTimeoutMs;
  const agentTimeoutTimer = setTimeout(() => {
    agentAbortController.abort();
  }, config.agentTimeoutMs);

  let stepCount = 0;
  let toolSequence = 0;
  let invalidToolAttempts = 0;
  let totalTokenUsage = null;

  async function transitionTo(nextState, reason) {
    const moved = stateMachine.transition(nextState, reason);
    await recordStateTransition(runId, moved.from, moved.to, moved.reason);
  }

  try {
    while (true) {
      const remainingMs = agentDeadlineMs - Date.now();
      if (remainingMs <= 0) {
        throw new AppError({
          statusCode: 504,
          code: 'AGENT_TIMEOUT',
          message: `Agent run exceeded the overall timeout of ${config.agentTimeoutMs} ms.`,
          retryable: true,
        });
      }

      stepCount += 1;
      if (stepCount > config.maxAgentSteps) {
        throw new AppError({
          statusCode: 422,
          code: 'AGENT_MAX_STEPS',
          message: `Agent run exceeded the maximum allowed step limit (${config.maxAgentSteps}).`,
          retryable: false,
        });
      }

      const stepTimeoutMs = Math.min(config.llmTimeoutMs, remainingMs);
      const stepAbortController = new AbortController();
      const onAgentAbort = () => stepAbortController.abort();
      agentAbortController.signal.addEventListener('abort', onAgentAbort, { once: true });

      let stepTimerId;
      const stepTimeoutPromise = new Promise((_, reject) => {
        stepTimerId = setTimeout(() => {
          stepAbortController.abort();
          const isOverallBudget = remainingMs <= config.llmTimeoutMs;
          reject(
            new AppError({
              statusCode: 504,
              code: isOverallBudget ? 'AGENT_TIMEOUT' : 'LLM_TIMEOUT',
              message: isOverallBudget
                ? `Agent run exceeded the overall timeout of ${config.agentTimeoutMs} ms.`
                : `Model step timed out after ${stepTimeoutMs} ms.`,
              retryable: true,
            }),
          );
        }, stepTimeoutMs);
      });

      let stepResult;
      try {
        stepResult = await Promise.race([
          provider.generateStep({
            systemInstruction: systemInstructionForTurn,
            messages,
            sessionContext: {
              sessionId,
              conversationState: session.conversationState,
              dietaryPreference: session.dietaryPreference,
              maximumBudget: session.maximumBudget,
            },
            timeoutMs: stepTimeoutMs,
            signal: stepAbortController.signal,
          }),
          stepTimeoutPromise,
        ]);
      } finally {
        clearTimeout(stepTimerId);
        agentAbortController.signal.removeEventListener('abort', onAgentAbort);
      }

      totalTokenUsage = accumulateUsage(totalTokenUsage, stepResult.usage);

      if (stepResult.type === 'tool_calls') {
        messages.push({
          role: 'model',
          rawModelContent: stepResult.rawModelContent,
          toolCalls: stepResult.toolCalls,
        });

        const toolResponses = [];
        for (const call of stepResult.toolCalls) {
          if (LLM_ALLOWED_TOOL_NAMES.includes(call.name)) {
            const targetState =
              call.name === 'prepare_order'
                ? AGENT_STATES.PREPARING_PROPOSAL
                : AGENT_STATES.SEARCHING;

            if (stateMachine.currentState !== targetState) {
              await transitionTo(targetState, `Executing tool ${call.name}`);
            }
          }

          toolSequence += 1;
          const execution = await validateAndExecuteAgentTool({
            toolName: call.name,
            rawArgs: call.args,
            context: runContext,
            sequence: toolSequence,
          });

          if (!execution.ok && execution.status === 'rejected') {
            invalidToolAttempts += 1;
          }

          toolResponses.push({
            id: call.id || `call_${toolSequence}`,
            name: call.name,
            response: { output: execution.output },
          });

          if (invalidToolAttempts > 2) {
            throw new AppError({
              statusCode: 422,
              code: 'INVALID_TOOL_CALL',
              message: `Agent exceeded maximum invalid tool attempts (${invalidToolAttempts}): ${execution.errorMessage}`,
              retryable: false,
              details: { errorCode: execution.errorCode, toolName: call.name },
            });
          }
        }

        messages.push({
          role: 'tool',
          responses: toolResponses,
        });
        continue;
      }

      const classified = classifyFinalResponse({
        runContext,
        providerStep: stepResult,
        userMessage: message,
        session,
      });

      if (stateMachine.currentState !== classified.targetState) {
        await transitionTo(classified.targetState, classified.summary);
      }

      const clarificationUpdate = await persistSessionClarificationConstraints(
        session,
        message,
        classified.responseType,
      );

      const shouldKeepContextForNextTurn =
        classified.responseType === 'clarification' ||
        classified.responseType === 'no_match' ||
        classified.responseType === 'unsupported' ||
        (classified.responseType === 'message' && (stepResult.text || '').includes('?'));

      const priorTurns = shouldKeepContextForNextTurn
        ? classified.responseType === 'clarification'
          ? clarificationUpdate.recentTurns
          : Array.isArray(session.recentTurns)
            ? session.recentTurns
            : []
        : [];

      const nextTurns = shouldKeepContextForNextTurn
        ? [
            ...priorTurns,
            { role: 'user', content: truncateText(message, 500), timestamp: new Date() },
            { role: 'assistant', content: truncateText(stepResult.text, 500), timestamp: new Date() },
          ].slice(-8)
        : [];

      const sessionState =
        classified.responseType === 'proposal'
          ? 'awaiting_approval'
          : classified.responseType === 'clarification'
            ? 'awaiting_clarification'
            : 'completed';

      const unsupportedDiet =
        classified.responseType === 'unsupported'
          ? extractDietaryPreference(message)
          : null;
      const unsupportedBudget =
        classified.responseType === 'unsupported'
          ? extractBudget(message, false).value
          : null;

      await Session.updateOne(
        { sessionId },
        {
          $set: {
            conversationState: sessionState,
            dietaryPreference:
              classified.responseType === 'clarification'
                ? clarificationUpdate.dietaryPreference
                : classified.responseType === 'unsupported'
                  ? unsupportedDiet
                  : shouldKeepContextForNextTurn
                    ? runContext.searchConstraints?.dietaryPreference ?? session.dietaryPreference
                    : null,
            maximumBudget:
              classified.responseType === 'clarification'
                ? clarificationUpdate.maximumBudget
                : classified.responseType === 'unsupported'
                  ? unsupportedBudget
                  : shouldKeepContextForNextTurn
                    ? runContext.searchConstraints?.maximumBudget ?? session.maximumBudget
                    : null,
            directionsRequested: runContext.directionsRequested,
            activeProposalId: runContext.preparedProposal
              ? runContext.preparedProposal.id
              : session.activeProposalId,
            recentTurns: nextTurns,
            preferredLanguage: targetLang,
          },
        },
      );

      await finalizeRunRecord({
        runId,
        status: classified.targetState,
        stepCount,
        responseType: classified.responseType,
        decisionSummary: classified.summary,
        startedAt,
        tokenUsage: totalTokenUsage,
      });

      const responseData = {
        sessionId,
        runId,
        requestId,
        type: classified.responseType,
        message: stepResult.text,
        meta: {
          provider: stepResult.provider,
          model: stepResult.model,
          isMock: stepResult.isMock,
          stepCount,
          decisionSummary: classified.summary,
          tokenUsage: totalTokenUsage,
        },
      };

      if (runContext.preparedProposal) {
        responseData.proposal = runContext.preparedProposal;
      }
      if (runContext.deviceAction) {
        responseData.deviceAction = runContext.deviceAction;
      }

      return responseData;
    }
  } catch (err) {
    const appError = isAppError(err)
      ? err
      : new AppError({
          statusCode: 500,
          code: 'AGENT_EXECUTION_ERROR',
          message: err?.message || 'Agent execution failed unexpectedly.',
          retryable: false,
          cause: err,
        });

    if (stateMachine.currentState !== AGENT_STATES.FAILED) {
      try {
        await transitionTo(AGENT_STATES.FAILED, appError.message);
      } catch {
        // Ignore secondary transition errors when already terminating in failure.
      }
    }

    await finalizeRunRecord({
      runId,
      status: AGENT_STATES.FAILED,
      stepCount,
      responseType: null,
      decisionSummary: `Run failed (${appError.code}): ${appError.message}`,
      startedAt,
      tokenUsage: totalTokenUsage,
      errorMetadata: {
        code: appError.code,
        message: appError.message,
        retryable: appError.retryable,
      },
    });

    await Session.updateOne(
      { sessionId },
      {
        $set: {
          conversationState: 'failed',
        },
      },
    );

    throw new AppError({
      statusCode: appError.statusCode,
      code: appError.code,
      message: appError.message,
      retryable: appError.retryable,
      details: {
        ...appError.details,
        runId,
        sessionId,
        provider: provider.provider,
        model: provider.model,
        isMock: provider.isMock,
      },
      cause: appError,
    });
  } finally {
    clearTimeout(agentTimeoutTimer);
  }
}

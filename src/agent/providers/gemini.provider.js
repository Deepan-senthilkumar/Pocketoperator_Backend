import {
  FunctionCallingConfigMode,
  GoogleGenAI,
  createPartFromFunctionResponse,
} from '@google/genai';
import { AppError } from '../../utils/errors.js';
import { getExposedGeminiDeclarations } from '../tool-registry.js';

function toGeminiContents(messages) {
  return messages.map((msg) => {
    if (msg.role === 'user') {
      return {
        role: 'user',
        parts: [{ text: msg.text }],
      };
    }
    if (msg.role === 'model') {
      if (msg.rawModelContent) {
        return msg.rawModelContent;
      }
      return {
        role: 'model',
        parts: [{ text: msg.text || '' }],
      };
    }
    if (msg.role === 'tool') {
      return {
        role: 'user',
        parts: msg.responses.map((item) =>
          createPartFromFunctionResponse(
            item.id || '',
            item.name,
            item.response,
          ),
        ),
      };
    }
    throw new AppError({
      statusCode: 500,
      code: 'LLM_MESSAGE_FORMAT_ERROR',
      message: `Unsupported message role "${msg.role}" for Gemini provider.`,
    });
  });
}

function classifyGeminiError(err, timeoutMs) {
  if (err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
    return new AppError({
      statusCode: 504,
      code: 'LLM_TIMEOUT',
      message: `Gemini model request timed out after ${timeoutMs} ms.`,
      retryable: true,
      cause: err,
    });
  }

  const status = typeof err?.status === 'number' ? err.status : null;
  const retryable = status === 429 || (status !== null && status >= 500) || status === null;

  return new AppError({
    statusCode: 502,
    code: 'LLM_PROVIDER_ERROR',
    message: `Gemini API request failed${status ? ` (HTTP ${status})` : ''}: ${err?.message || 'Unknown Gemini error'}`,
    retryable,
    details: status ? { upstreamStatus: status } : {},
    cause: err,
  });
}

export class GeminiLlmProvider {
  constructor({ apiKey, model }) {
    if (!apiKey || !model) {
      throw new AppError({
        statusCode: 500,
        code: 'LLM_CONFIG_ERROR',
        message: 'GeminiLlmProvider requires both GEMINI_API_KEY and GEMINI_MODEL.',
        retryable: false,
      });
    }
    this.provider = 'gemini';
    this.model = model;
    this.isMock = false;
    this.client = new GoogleGenAI({ apiKey });
  }

  async generateStep({ systemInstruction, messages, timeoutMs, signal }) {
    const controller = new AbortController();
    let timedOut = false;

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const onParentAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeoutId);
        throw new AppError({
          statusCode: 504,
          code: 'AGENT_TIMEOUT',
          message: 'Agent execution exceeded the configured timeout.',
          retryable: true,
        });
      }
      signal.addEventListener('abort', onParentAbort, { once: true });
    }

    try {
      const response = await this.client.models.generateContent({
        model: this.model,
        contents: toGeminiContents(messages),
        config: {
          systemInstruction,
          temperature: 0,
          tools: [{ functionDeclarations: getExposedGeminiDeclarations() }],
          toolConfig: {
            functionCallingConfig: {
              mode: FunctionCallingConfigMode.AUTO,
            },
          },
          abortSignal: controller.signal,
        },
      });

      const usage = response.usageMetadata
        ? {
            promptTokens: response.usageMetadata.promptTokenCount ?? null,
            completionTokens: response.usageMetadata.candidatesTokenCount ?? null,
            totalTokens: response.usageMetadata.totalTokenCount ?? null,
          }
        : null;

      const rawModelContent = response.candidates?.[0]?.content ?? null;
      const functionCalls = response.functionCalls;

      if (Array.isArray(functionCalls) && functionCalls.length > 0) {
        return {
          type: 'tool_calls',
          toolCalls: functionCalls.map((fc, index) => ({
            id: fc.id || `gemini_call_${index + 1}`,
            name: fc.name,
            args: fc.args ?? {},
          })),
          rawModelContent,
          usage,
          provider: this.provider,
          model: this.model,
          isMock: this.isMock,
        };
      }

      return {
        type: 'final_text',
        text: (response.text || '').trim() || 'I could not determine the next step. Please rephrase your meal request.',
        rawModelContent,
        usage,
        provider: this.provider,
        model: this.model,
        isMock: this.isMock,
      };
    } catch (err) {
      if (signal?.aborted && !timedOut) {
        throw new AppError({
          statusCode: 504,
          code: 'AGENT_TIMEOUT',
          message: 'Agent execution exceeded the configured timeout.',
          retryable: true,
          cause: err,
        });
      }
      throw classifyGeminiError(err, timeoutMs);
    } finally {
      clearTimeout(timeoutId);
      if (signal) {
        signal.removeEventListener('abort', onParentAbort);
      }
    }
  }
}

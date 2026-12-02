import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../src/config/env.js';
import { AGENT_STATES, AgentStateMachine } from '../../src/agent/state-machine.js';
import {
  getExposedGeminiDeclarations,
  LLM_ALLOWED_TOOL_NAMES,
} from '../../src/agent/tool-registry.js';
import {
  openDirectionsArgsSchema,
  searchMenuArgsSchema,
} from '../../src/agent/tool-schemas.js';
import {
  detectUnsupportedRequest,
  extractBudget,
  extractDietaryPreference,
} from '../../src/agent/providers/mock.provider.js';
import { GeminiLlmProvider } from '../../src/agent/providers/gemini.provider.js';
import { redactSecrets } from '../../src/utils/sanitize.js';

test('Gemini mode validates missing GEMINI_API_KEY and GEMINI_MODEL without silent fallback', () => {
  assert.throws(
    () =>
      loadConfig(
        {
          NODE_ENV: 'test',
          LLM_PROVIDER: 'gemini',
          GEMINI_API_KEY: '',
          GEMINI_MODEL: '',
        },
        { validateGemini: true },
      ),
    (err) => err.code === 'LLM_CONFIG_ERROR' && err.details.missing.includes('GEMINI_API_KEY'),
  );
});

test('Dev routes are forced disabled when NODE_ENV is production', () => {
  const prodConfig = loadConfig({
    NODE_ENV: 'production',
    ENABLE_DEV_ROUTES: 'true',
    LLM_PROVIDER: 'mock',
  });
  assert.equal(prodConfig.enableDevRoutes, false);
});

test('State machine enforces valid transitions and rejects illegal transitions', () => {
  const sm = new AgentStateMachine(AGENT_STATES.RECEIVED);
  sm.transition(AGENT_STATES.SEARCHING, 'Searching menu');
  sm.transition(AGENT_STATES.PREPARING_PROPOSAL, 'Preparing proposal');
  sm.transition(AGENT_STATES.AWAITING_APPROVAL, 'Waiting for Confirm');

  assert.throws(
    () => sm.transition(AGENT_STATES.ORDER_SAVED, 'Skipping confirming state'),
    (err) => err.code === 'INVALID_STATE_TRANSITION',
  );
});

test('confirm_order is never exposed to LLM function declarations', () => {
  assert.equal(LLM_ALLOWED_TOOL_NAMES.includes('confirm_order'), false);
  const declaredNames = getExposedGeminiDeclarations().map((d) => d.name);
  assert.equal(declaredNames.includes('confirm_order'), false);
  assert.deepEqual(declaredNames.sort(), [
    'get_last_order',
    'open_directions',
    'prepare_order',
    'search_menu',
  ]);
});

test('Zod tool schemas reject malformed arguments and unexpected keys', () => {
  assert.equal(
    searchMenuArgsSchema.safeParse({
      dietaryPreference: 'vegan',
      maximumBudget: 200,
    }).success,
    false,
  );
  assert.equal(
    searchMenuArgsSchema.safeParse({
      dietaryPreference: 'vegetarian',
      maximumBudget: -10,
    }).success,
    false,
  );
  assert.equal(
    openDirectionsArgsSchema.safeParse({
      orderId: 'ord_1',
      url: 'https://evil.example',
    }).success,
    false,
  );
});

test('Mock NLU helpers distinguish vegetarian, non-vegetarian, budget, and unsupported requests', () => {
  assert.equal(extractDietaryPreference('Find non-vegetarian food under 200'), 'non_vegetarian');
  assert.equal(extractDietaryPreference('Cheapest veg lunch'), 'vegetarian');
  assert.equal(extractBudget('no more than 200 rupees').value, 200);
  assert.equal(extractBudget('within -50 rupees').invalid, true);
  assert.ok(detectUnsupportedRequest('Order this on Swiggy'));
});

test('Secret redaction masks API keys and MongoDB credentials', () => {
  const sanitized = redactSecrets({
    apiKey: 'secret-123',
    uri: 'mongodb+srv://user:pass123@cluster0.mongodb.net/db',
  });
  assert.equal(sanitized.apiKey, '[REDACTED]');
  assert.equal(sanitized.uri, 'mongodb+srv://[REDACTED]:[REDACTED]@cluster0.mongodb.net/db');
});

test('GeminiLlmProvider translates tool calls, tool responses, usage metadata, and errors without mock fallback', async () => {
  const provider = new GeminiLlmProvider({
    apiKey: 'test-placeholder-key',
    model: 'test-gemini-model',
  });

  let capturedPayload = null;
  provider.client = {
    models: {
      async generateContent(payload) {
        capturedPayload = payload;
        return {
          functionCalls: [
            {
              id: 'fc-1',
              name: 'search_menu',
              args: { dietaryPreference: 'vegetarian', maximumBudget: 200 },
            },
          ],
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    functionCall: {
                      id: 'fc-1',
                      name: 'search_menu',
                      args: { dietaryPreference: 'vegetarian', maximumBudget: 200 },
                    },
                  },
                ],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 120,
            candidatesTokenCount: 18,
            totalTokenCount: 138,
          },
        };
      },
    },
  };

  const step1 = await provider.generateStep({
    systemInstruction: 'Test system prompt',
    messages: [{ role: 'user', text: 'Find veg food under 200' }],
    timeoutMs: 5000,
  });

  assert.equal(step1.type, 'tool_calls');
  assert.equal(step1.isMock, false);
  assert.equal(step1.provider, 'gemini');
  assert.equal(step1.toolCalls[0].name, 'search_menu');
  assert.deepEqual(step1.usage, {
    promptTokens: 120,
    completionTokens: 18,
    totalTokens: 138,
  });
  assert.equal(
    capturedPayload.config.tools[0].functionDeclarations.some((d) => d.name === 'confirm_order'),
    false,
  );

  // Verify functionResponse round-trip and upstream error classification
  provider.client.models.generateContent = async (payload) => {
    capturedPayload = payload;
    const err = new Error('Quota exceeded');
    err.status = 429;
    throw err;
  };

  await assert.rejects(
    () =>
      provider.generateStep({
        systemInstruction: 'Test system prompt',
        messages: [
          { role: 'user', text: 'Find veg food under 200' },
          { role: 'model', rawModelContent: step1.rawModelContent },
          {
            role: 'tool',
            responses: [
              { id: 'fc-1', name: 'search_menu', response: { output: { totalMatches: 1 } } },
            ],
          },
        ],
        timeoutMs: 5000,
      }),
    (err) => err.code === 'LLM_PROVIDER_ERROR' && err.statusCode === 502 && err.retryable === true,
  );
  assert.equal(
    capturedPayload.contents[2].parts[0].functionResponse.name,
    'search_menu',
  );
});

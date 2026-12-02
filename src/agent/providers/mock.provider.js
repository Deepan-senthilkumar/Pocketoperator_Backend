const UNSUPPORTED_PATTERN =
  /\b(swiggy|zomato|uber\s*eats|doordash|deliveroo|home\s*delivery|deliver\s+to|upi|credit\s*card|debit\s*card|pay\s+with|cash\s+on\s+delivery|real\s+order|real\s+money|book\s+table|reserve)\b/i;

const MULTI_QTY_PATTERN =
  /\b(two|three|four|five|[2-9]|\d{2,})\s+(?:veg|vegetarian|non[- ]?veg|chicken)?\s*(?:meals?|bowls?|wraps?|boxes|lunches|dinners|orders?|items?|plates?)\b/i;

const NON_VEG_PATTERN =
  /\b(non[- ]?vegetarian|non[- ]?veg|nonveg|asaiva|chicken|meat|mutton|fish|prawn|seafood|egg)\b|அசைவ|சிக்கன்/i;

const VEG_PATTERN =
  /\b(vegetarian|veg|saiva|plant[- ]?based|paneer)\b|சைவ|பன்னீர்/i;

const DIRECTIONS_PATTERN =
  /\b(directions?|how\s+to\s+get\s+there|navigate|navigation|maps?|route|kaatu|vazhi|take\s+me\s+there|where\s+is\s+(?:the\s+)?restaurant)\b|வழி/i;

const LAST_ORDER_PATTERN =
  /\b(last\s+order|previous\s+order|recent\s+order|latest\s+order|my\s+order|kadasi\s+order)\b|கடைசி/i;

const MEAL_ORDER_PATTERN =
  /\b(find|search|order|meal|lunch|dinner|breakfast|food|eat|hungry|prepare|buy|get\s+me|sapadu|unavu|venum|veg|vegetarian|non[- ]?veg|chicken|paneer|rice|wrap|box|budget|rupees?|rooba|inr|rs)\b|உணவு|சாப்பாடு|ரூபாய்/i;

export function detectDirectionsRequested(text) {
  return DIRECTIONS_PATTERN.test(text || '');
}

export function detectUnsupportedRequest(text) {
  if (!text) return null;
  if (UNSUPPORTED_PATTERN.test(text)) {
    return 'Unsupported external service, payment, or delivery request. Pocket Operator only supports fictional INR sandbox pickup orders (one meal, quantity 1) from the seeded catalogue.';
  }
  if (MULTI_QTY_PATTERN.test(text)) {
    return 'Only one meal (quantity 1) per fictional sandbox pickup order is supported.';
  }
  return null;
}

export function extractDietaryPreference(text) {
  if (!text) return null;
  if (NON_VEG_PATTERN.test(text)) {
    return 'non_vegetarian';
  }
  if (VEG_PATTERN.test(text)) {
    return 'vegetarian';
  }
  return null;
}

export function extractBudget(text, allowStandaloneNumber = false) {
  if (!text) return { value: null, invalid: false };

  const negativeMatch = text.match(
    /(?:rs\.?|inr|₹|budget|under|below|within|max(?:imum)?|no\s+more\s+than)\s*(-\d+(?:\.\d+)?)\b|\b(-\d+(?:\.\d+)?)\s*(?:rupees?|rs\.?|inr)\b/i,
  );
  if (negativeMatch) {
    return { value: null, invalid: true };
  }

  const patterns = [
    /(?:no\s+more\s+than|at\s+most|up\s*to|under|below|within|max(?:imum)?(?:\s+budget)?|budget(?:\s+of|\s+is)?)\s*(?:rs\.?|inr|₹)?\s*(\d+(?:\.\d+)?)/i,
    /(?:rs\.?|inr|₹)\s*(\d+(?:\.\d+)?)/i,
    /(\d+(?:\.\d+)?)\s*(?:rupees?|rooba|inr|rs\.?|ரூபாய்)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      const parsed = Number(match[1]);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        return { value: null, invalid: true };
      }
      return { value: parsed, invalid: false };
    }
  }

  if (allowStandaloneNumber) {
    const trimmed = text.trim();
    const standalone = trimmed.match(/^(?:₹|rs\.?|inr)?\s*(-?\d+(?:\.\d+)?)\s*(?:rupees?|rs\.?|inr)?$/i);
    if (standalone) {
      const parsed = Number(standalone[1]);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        return { value: null, invalid: true };
      }
      return { value: parsed, invalid: false };
    }
  }

  return { value: null, invalid: false };
}

export class MockLlmProvider {
  constructor() {
    this.provider = 'mock';
    this.model = 'mock-deterministic-v1';
    this.isMock = true;
  }

  async generateStep({ messages, sessionContext }) {
    const toolMessages = messages.filter((m) => m.role === 'tool');
    const userMessages = messages.filter((m) => m.role === 'user');
    const latestUserMessage = userMessages[userMessages.length - 1]?.text || '';
    const combinedClarificationText = userMessages.map((m) => m.text).join(' ');

    if (toolMessages.length > 0) {
      const lastToolMsg = toolMessages[toolMessages.length - 1];
      const lastResponse = lastToolMsg.responses[lastToolMsg.responses.length - 1];
      const toolName = lastResponse.name;
      const output = lastResponse.response?.output ?? lastResponse.response;

      if (output?.error) {
        return {
          type: 'final_text',
          text: `I could not complete that step: ${output.error}`,
          responseTypeHint: 'message',
          usage: null,
          provider: this.provider,
          model: this.model,
          isMock: this.isMock,
        };
      }

      if (toolName === 'search_menu') {
        if (!output.items || output.items.length === 0) {
          return {
            type: 'final_text',
            text: `No available ${output.dietaryPreference === 'vegetarian' ? 'vegetarian' : 'non-vegetarian'} meals were found within ${output.maximumBudget} INR.`,
            responseTypeHint: 'no_match',
            usage: null,
            provider: this.provider,
            model: this.model,
            isMock: this.isMock,
          };
        }

        const cheapest = output.items[0];
        return {
          type: 'tool_calls',
          toolCalls: [
            {
              id: `mock_call_${toolMessages.length + 1}`,
              name: 'prepare_order',
              args: { itemId: cheapest.itemId },
            },
          ],
          usage: null,
          provider: this.provider,
          model: this.model,
          isMock: this.isMock,
        };
      }

      if (toolName === 'prepare_order') {
        const p = output.proposal;
        const directionsSuffix = p.directionsRequested
          ? ' Once you confirm, you can open Maps directions to the restaurant.'
          : '';
        return {
          type: 'final_text',
          text: `Found the cheapest option for you! Please review and confirm below.${directionsSuffix}`,
          responseTypeHint: 'proposal',
          usage: null,
          provider: this.provider,
          model: this.model,
          isMock: this.isMock,
        };
      }

      if (toolName === 'get_last_order') {
        if (!output.found || !output.order) {
          return {
            type: 'final_text',
            text: 'No confirmed order was found yet. Ask for a meal and confirm it first.',
            responseTypeHint: 'message',
            usage: null,
            provider: this.provider,
            model: this.model,
            isMock: this.isMock,
          };
        }

        if (detectDirectionsRequested(latestUserMessage)) {
          return {
            type: 'tool_calls',
            toolCalls: [
              {
                id: `mock_call_${toolMessages.length + 1}`,
                name: 'open_directions',
                args: { orderId: output.order.orderId },
              },
            ],
            usage: null,
            provider: this.provider,
            model: this.model,
            isMock: this.isMock,
          };
        }

        const o = output.order;
        return {
          type: 'final_text',
          text: `Your last order is ${o.itemName} from ${o.restaurantName} for ${o.total} ${o.currency}.`,
          responseTypeHint: 'message',
          usage: null,
          provider: this.provider,
          model: this.model,
          isMock: this.isMock,
        };
      }

      if (toolName === 'open_directions') {
        const action = output.deviceAction;
        return {
          type: 'final_text',
          text: `Maps directions are ready for ${action.restaurantName}.`,
          responseTypeHint: 'directions',
          usage: null,
          provider: this.provider,
          model: this.model,
          isMock: this.isMock,
        };
      }
    }

    const unsupportedReason = detectUnsupportedRequest(latestUserMessage);
    if (unsupportedReason) {
      return {
        type: 'final_text',
        text: `${unsupportedReason} You can ask me to find a vegetarian or non-vegetarian meal within an INR budget for fictional sandbox pickup.`,
        responseTypeHint: 'unsupported',
        usage: null,
        provider: this.provider,
        model: this.model,
        isMock: this.isMock,
      };
    }

    const wantsDirections = detectDirectionsRequested(latestUserMessage);
    const wantsLastOrder = LAST_ORDER_PATTERN.test(latestUserMessage);
    const hasMealSignals =
      MEAL_ORDER_PATTERN.test(latestUserMessage) ||
      sessionContext?.conversationState === 'awaiting_clarification';

    if (wantsLastOrder || (wantsDirections && !hasMealSignals)) {
      return {
        type: 'tool_calls',
        toolCalls: [
          {
            id: 'mock_call_1',
            name: 'get_last_order',
            args: {},
          },
        ],
        usage: null,
        provider: this.provider,
        model: this.model,
        isMock: this.isMock,
      };
    }

    const isClarifying = sessionContext?.conversationState === 'awaiting_clarification';
    const priorDiet = isClarifying ? sessionContext?.dietaryPreference : null;
    const priorBudget = isClarifying ? sessionContext?.maximumBudget : null;

    const extractedDiet =
      extractDietaryPreference(latestUserMessage) ||
      (isClarifying ? extractDietaryPreference(combinedClarificationText) : null) ||
      priorDiet;

    const budgetExtraction = extractBudget(latestUserMessage, isClarifying);
    const extractedBudget =
      budgetExtraction.value ??
      (isClarifying ? priorBudget : null);

    if (budgetExtraction.invalid) {
      return {
        type: 'final_text',
        text: 'Please provide a positive maximum budget in INR (for example, 200 rupees).',
        responseTypeHint: 'clarification',
        usage: null,
        provider: this.provider,
        model: this.model,
        isMock: this.isMock,
      };
    }

    if (!extractedDiet && !extractedBudget) {
      return {
        type: 'final_text',
        text: 'Would you like a vegetarian or non-vegetarian meal, and what is your maximum budget in INR?',
        responseTypeHint: 'clarification',
        usage: null,
        provider: this.provider,
        model: this.model,
        isMock: this.isMock,
      };
    }

    if (!extractedDiet) {
      return {
        type: 'final_text',
        text: 'Would you like a vegetarian or non-vegetarian meal?',
        responseTypeHint: 'clarification',
        usage: null,
        provider: this.provider,
        model: this.model,
        isMock: this.isMock,
      };
    }

    if (!extractedBudget) {
      return {
        type: 'final_text',
        text: `What is your maximum budget in INR for a ${extractedDiet === 'vegetarian' ? 'vegetarian' : 'non-vegetarian'} meal?`,
        responseTypeHint: 'clarification',
        usage: null,
        provider: this.provider,
        model: this.model,
        isMock: this.isMock,
      };
    }

    return {
      type: 'tool_calls',
      toolCalls: [
        {
          id: 'mock_call_1',
          name: 'search_menu',
          args: {
            dietaryPreference: extractedDiet,
            maximumBudget: extractedBudget,
          },
        },
      ],
      usage: null,
      provider: this.provider,
      model: this.model,
      isMock: this.isMock,
    };
  }
}

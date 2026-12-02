import { AppError } from '../utils/errors.js';

export const AGENT_STATES = Object.freeze({
  RECEIVED: 'received',
  AWAITING_CLARIFICATION: 'awaiting_clarification',
  SEARCHING: 'searching',
  PREPARING_PROPOSAL: 'preparing_proposal',
  AWAITING_APPROVAL: 'awaiting_approval',
  CONFIRMING: 'confirming',
  ORDER_SAVED: 'order_saved',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

export const ALLOWED_STATE_TRANSITIONS = Object.freeze({
  [AGENT_STATES.RECEIVED]: [
    AGENT_STATES.AWAITING_CLARIFICATION,
    AGENT_STATES.SEARCHING,
    AGENT_STATES.COMPLETED,
    AGENT_STATES.FAILED,
    AGENT_STATES.CANCELLED,
  ],
  [AGENT_STATES.AWAITING_CLARIFICATION]: [
    AGENT_STATES.SEARCHING,
    AGENT_STATES.COMPLETED,
    AGENT_STATES.FAILED,
    AGENT_STATES.CANCELLED,
  ],
  [AGENT_STATES.SEARCHING]: [
    AGENT_STATES.SEARCHING,
    AGENT_STATES.PREPARING_PROPOSAL,
    AGENT_STATES.AWAITING_CLARIFICATION,
    AGENT_STATES.COMPLETED,
    AGENT_STATES.FAILED,
    AGENT_STATES.CANCELLED,
  ],
  [AGENT_STATES.PREPARING_PROPOSAL]: [
    AGENT_STATES.PREPARING_PROPOSAL,
    AGENT_STATES.AWAITING_APPROVAL,
    AGENT_STATES.SEARCHING,
    AGENT_STATES.FAILED,
    AGENT_STATES.CANCELLED,
  ],
  [AGENT_STATES.AWAITING_APPROVAL]: [
    AGENT_STATES.CONFIRMING,
    AGENT_STATES.CANCELLED,
    AGENT_STATES.SEARCHING,
    AGENT_STATES.COMPLETED,
    AGENT_STATES.FAILED,
  ],
  [AGENT_STATES.CONFIRMING]: [AGENT_STATES.ORDER_SAVED, AGENT_STATES.FAILED],
  [AGENT_STATES.ORDER_SAVED]: [AGENT_STATES.COMPLETED, AGENT_STATES.FAILED],
  [AGENT_STATES.COMPLETED]: [],
  [AGENT_STATES.FAILED]: [],
  [AGENT_STATES.CANCELLED]: [],
});

export function isValidTransition(fromState, toState) {
  const allowed = ALLOWED_STATE_TRANSITIONS[fromState];
  return Array.isArray(allowed) && allowed.includes(toState);
}

export class AgentStateMachine {
  constructor(initialState = AGENT_STATES.RECEIVED) {
    this.currentState = initialState;
    this.history = [
      {
        from: null,
        to: initialState,
        reason: 'Initialized',
        at: new Date(),
      },
    ];
  }

  transition(nextState, reason = '') {
    if (!isValidTransition(this.currentState, nextState)) {
      throw new AppError({
        statusCode: 500,
        code: 'INVALID_STATE_TRANSITION',
        message: `Illegal agent state transition from "${this.currentState}" to "${nextState}".`,
        details: { from: this.currentState, to: nextState, reason },
      });
    }
    const prevState = this.currentState;
    this.currentState = nextState;
    this.history.push({
      from: prevState,
      to: nextState,
      reason,
      at: new Date(),
    });
    return { from: prevState, to: nextState, reason };
  }
}

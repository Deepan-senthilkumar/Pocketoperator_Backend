import mongoose from 'mongoose';

const stateTransitionSchema = new mongoose.Schema(
  {
    from: { type: String, default: null },
    to: { type: String, required: true },
    reason: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const deviceActionOutcomeSchema = new mongoose.Schema(
  {
    actionType: {
      type: String,
      required: true,
      enum: ['open_directions'],
    },
    orderId: {
      type: String,
      required: true,
    },
    outcome: {
      type: String,
      required: true,
      enum: ['maps_opened', 'browser_fallback_opened', 'directions_failed'],
    },
    details: {
      type: String,
      default: '',
    },
    reportedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false },
);

const runSchema = new mongoose.Schema(
  {
    runId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    sessionId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    requestId: {
      type: String,
      required: true,
      trim: true,
    },
    userMessage: {
      type: String,
      required: true,
    },
    provider: {
      type: String,
      required: true,
      enum: ['mock', 'gemini'],
    },
    model: {
      type: String,
      required: true,
    },
    isMock: {
      type: Boolean,
      required: true,
    },
    status: {
      type: String,
      required: true,
      enum: [
        'received',
        'awaiting_clarification',
        'searching',
        'preparing_proposal',
        'awaiting_approval',
        'confirming',
        'order_saved',
        'completed',
        'failed',
        'cancelled',
      ],
      default: 'received',
    },
    stateTransitions: {
      type: [stateTransitionSchema],
      default: [],
    },
    stepCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    responseType: {
      type: String,
      enum: ['clarification', 'proposal', 'no_match', 'directions', 'unsupported', 'message', null],
      default: null,
    },
    decisionSummary: {
      type: String,
      default: '',
    },
    startedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    durationMs: {
      type: Number,
      default: null,
    },
    tokenUsage: {
      promptTokens: { type: Number, default: null },
      completionTokens: { type: Number, default: null },
      totalTokens: { type: Number, default: null },
    },
    errorMetadata: {
      code: { type: String, default: null },
      message: { type: String, default: null },
      retryable: { type: Boolean, default: null },
    },
    deviceActions: {
      type: [deviceActionOutcomeSchema],
      default: [],
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

runSchema.index({ sessionId: 1, requestId: 1 });
runSchema.index({ sessionId: 1, startedAt: -1 });

export const AgentRun =
  mongoose.models.AgentRun || mongoose.model('AgentRun', runSchema);

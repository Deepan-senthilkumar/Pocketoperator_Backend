import mongoose from 'mongoose';

const conversationTurnSchema = new mongoose.Schema(
  {
    role: {
      type: String,
      enum: ['user', 'assistant'],
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false },
);

const sessionSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    dietaryPreference: {
      type: String,
      enum: ['vegetarian', 'non_vegetarian', null],
      default: null,
    },
    maximumBudget: {
      type: Number,
      default: null,
      validate: {
        validator: (value) => value === null || (Number.isFinite(value) && value > 0),
        message: 'maximumBudget must be null or a positive finite number',
      },
    },
    directionsRequested: {
      type: Boolean,
      default: false,
    },
    activeProposalId: {
      type: String,
      default: null,
    },
    lastRunId: {
      type: String,
      default: null,
    },
    conversationState: {
      type: String,
      enum: [
        'idle',
        'awaiting_clarification',
        'awaiting_approval',
        'completed',
        'failed',
        'cancelled',
      ],
      default: 'idle',
    },
    pendingIntent: {
      type: String,
      default: null,
    },
    lastUserMessage: {
      type: String,
      default: null,
    },
    turnCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    recentTurns: {
      type: [conversationTurnSchema],
      default: [],
    },
    preferredLanguage: {
      type: String,
      enum: ['en', 'ta', 'tanglish'],
      default: 'en',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

export const Session =
  mongoose.models.Session || mongoose.model('Session', sessionSchema);

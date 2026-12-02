import mongoose from 'mongoose';

const toolLogSchema = new mongoose.Schema(
  {
    runId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    sessionId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    sequence: {
      type: Number,
      required: true,
      min: 1,
    },
    toolName: {
      type: String,
      required: true,
      trim: true,
    },
    validatedArgs: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    sanitizedOutcome: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    status: {
      type: String,
      required: true,
      enum: ['success', 'rejected', 'error'],
    },
    durationMs: {
      type: Number,
      required: true,
      min: 0,
    },
    errorCode: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

toolLogSchema.index({ runId: 1, sequence: 1 }, { unique: true });

export const ToolLog =
  mongoose.models.ToolLog || mongoose.model('ToolLog', toolLogSchema);

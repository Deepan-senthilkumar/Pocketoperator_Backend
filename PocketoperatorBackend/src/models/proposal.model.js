import mongoose from 'mongoose';

const proposalSchema = new mongoose.Schema(
  {
    proposalId: {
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
    runId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    itemId: {
      type: String,
      required: true,
      trim: true,
    },
    restaurantId: {
      type: String,
      required: true,
      trim: true,
    },
    itemName: {
      type: String,
      required: true,
      trim: true,
    },
    restaurantName: {
      type: String,
      required: true,
      trim: true,
    },
    vegetarian: {
      type: Boolean,
      required: true,
    },
    dietaryPreference: {
      type: String,
      enum: ['vegetarian', 'non_vegetarian'],
      required: true,
    },
    maximumBudget: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isFinite(value) && value > 0,
        message: 'maximumBudget must be a positive finite number',
      },
    },
    quantity: {
      type: Number,
      required: true,
      enum: [1],
      default: 1,
    },
    unitPrice: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isFinite(value) && value > 0,
        message: 'unitPrice must be a positive finite number',
      },
    },
    total: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isFinite(value) && value > 0,
        message: 'total must be a positive finite number',
      },
    },
    currency: {
      type: String,
      required: true,
      enum: ['INR'],
      default: 'INR',
    },
    sandbox: {
      type: Boolean,
      required: true,
      default: true,
    },
    catalogVersion: {
      type: Number,
      required: true,
      min: 1,
    },
    latitude: {
      type: Number,
      required: true,
      min: -90,
      max: 90,
    },
    longitude: {
      type: Number,
      required: true,
      min: -180,
      max: 180,
    },
    directionsRequested: {
      type: Boolean,
      required: true,
      default: false,
    },
    status: {
      type: String,
      required: true,
      enum: ['pending', 'confirmed', 'cancelled', 'stale', 'superseded'],
      default: 'pending',
      index: true,
    },
    staleReason: {
      type: String,
      default: null,
    },
    replacementProposalId: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

proposalSchema.index({ sessionId: 1, status: 1, createdAt: -1 });

export const Proposal =
  mongoose.models.Proposal || mongoose.model('Proposal', proposalSchema);

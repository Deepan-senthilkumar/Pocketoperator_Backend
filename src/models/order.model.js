import mongoose from 'mongoose';

const orderSchema = new mongoose.Schema(
  {
    orderId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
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
    status: {
      type: String,
      required: true,
      enum: ['sandbox_order_saved'],
      default: 'sandbox_order_saved',
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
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
    confirmedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

orderSchema.index({ sessionId: 1, idempotencyKey: 1 }, { unique: true });
orderSchema.index({ sessionId: 1, confirmedAt: -1 });

export const Order = mongoose.models.Order || mongoose.model('Order', orderSchema);

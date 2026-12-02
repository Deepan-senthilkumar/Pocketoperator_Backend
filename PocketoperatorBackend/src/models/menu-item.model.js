import mongoose from 'mongoose';

const menuItemSchema = new mongoose.Schema(
  {
    catalogId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    restaurantId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    vegetarian: {
      type: Boolean,
      required: true,
    },
    price: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isFinite(value) && value > 0,
        message: 'price must be a positive finite number',
      },
    },
    available: {
      type: Boolean,
      required: true,
    },
    description: {
      type: String,
      required: true,
      default: '',
    },
    version: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: 'version must be a positive integer',
      },
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

menuItemSchema.index({ vegetarian: 1, available: 1, price: 1, catalogId: 1 });

export const MenuItem =
  mongoose.models.MenuItem || mongoose.model('MenuItem', menuItemSchema);

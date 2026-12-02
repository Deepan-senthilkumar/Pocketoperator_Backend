import mongoose from 'mongoose';

const restaurantSchema = new mongoose.Schema(
  {
    catalogId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    latitude: {
      type: Number,
      required: true,
      min: -90,
      max: 90,
      validate: {
        validator: Number.isFinite,
        message: 'latitude must be a finite number',
      },
    },
    longitude: {
      type: Number,
      required: true,
      min: -180,
      max: 180,
      validate: {
        validator: Number.isFinite,
        message: 'longitude must be a finite number',
      },
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

export const Restaurant =
  mongoose.models.Restaurant || mongoose.model('Restaurant', restaurantSchema);

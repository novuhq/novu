import mongoose, { Schema } from 'mongoose';

import { schemaOptions } from '../schema-default.options';
import { NovuIntegrationUsageDBModel } from './novu-integration-usage.entity';

const novuIntegrationUsageSchema = new Schema<NovuIntegrationUsageDBModel>(
  {
    _id: {
      type: Schema.Types.String,
      required: true,
    },
    _environmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Environment',
      required: true,
    },
    _organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
    },
    providerId: {
      type: Schema.Types.String,
      required: true,
    },
    channel: {
      type: Schema.Types.String,
      required: true,
    },
    period: {
      type: Schema.Types.String,
      required: true,
    },
    count: {
      type: Schema.Types.Number,
      required: true,
      default: 0,
    },
    expireAt: {
      type: Schema.Types.Date,
      required: true,
    },
  },
  schemaOptions
);

novuIntegrationUsageSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const NovuIntegrationUsage =
  (mongoose.models.NovuIntegrationUsage as mongoose.Model<NovuIntegrationUsageDBModel>) ||
  mongoose.model<NovuIntegrationUsageDBModel>('NovuIntegrationUsage', novuIntegrationUsageSchema);

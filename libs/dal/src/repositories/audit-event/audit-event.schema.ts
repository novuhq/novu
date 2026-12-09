import mongoose, { Schema } from 'mongoose';
import { schemaOptions } from '../schema-default.options';
import { AuditEventDBModel } from './audit-event.entity';

const auditEventSchema = new Schema<AuditEventDBModel>(
  {
    _organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
    },
    _environmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Environment',
    },
    environmentName: Schema.Types.String,
    action: {
      type: Schema.Types.String,
      required: true,
    },
    actor: {
      // A field named `type` is declared as `{ type: { type: String } }`.
      type: { type: Schema.Types.String, required: true },
      id: Schema.Types.String,
      name: Schema.Types.String,
      email: Schema.Types.String,
      keyLast4: Schema.Types.String,
      actingAs: {
        id: Schema.Types.String,
        name: Schema.Types.String,
        email: Schema.Types.String,
      },
    },
    source: {
      type: Schema.Types.String,
      required: true,
    },
    resource: {
      type: { type: Schema.Types.String, required: true },
      id: { type: Schema.Types.String, required: true },
      identifier: Schema.Types.String,
      name: Schema.Types.String,
    },
    changes: [Schema.Types.Mixed],
    details: Schema.Types.Mixed,
    run: {
      id: Schema.Types.String,
      saves: Schema.Types.Number,
      firstSaveAt: Schema.Types.Date,
      lastSaveAt: Schema.Types.Date,
    },
    ip: Schema.Types.String,
    userAgent: Schema.Types.String,
    idempotencyKey: Schema.Types.String,
    occurredAt: {
      type: Schema.Types.Date,
      required: true,
    },
    expireAt: {
      type: Schema.Types.Date,
      required: true,
    },
  },
  schemaOptions
);

// The log reads newest first, filtered by environment, action, actor, resource or IP.
auditEventSchema.index({ _organizationId: 1, occurredAt: -1 });
auditEventSchema.index({ _organizationId: 1, _environmentId: 1, occurredAt: -1 });
auditEventSchema.index({ _organizationId: 1, action: 1, occurredAt: -1 });
auditEventSchema.index({ _organizationId: 1, 'actor.id': 1, occurredAt: -1 });
auditEventSchema.index({ _organizationId: 1, 'resource.id': 1, occurredAt: -1 });
auditEventSchema.index({ _organizationId: 1, ip: 1, occurredAt: -1 });

// A change reported twice, such as a webhook delivered again, is saved once.
auditEventSchema.index(
  { _organizationId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $exists: true } } }
);

/*
 * Events are deleted 12 months after they happen. Production doesn't build indexes from schemas
 * (MONGO_AUTO_CREATE_INDEXES is off there), so on Cloud this index is created in Atlas.
 */
auditEventSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const AuditEvent =
  (mongoose.models.AuditEvent as mongoose.Model<AuditEventDBModel>) ||
  mongoose.model<AuditEventDBModel>('AuditEvent', auditEventSchema);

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
    // Left out when empty, so the partial index below holds only the events that touched environments this way.
    environmentIds: { type: [Schema.Types.ObjectId], default: undefined },
    action: {
      type: Schema.Types.String,
      required: true,
    },
    actor: {
      // A field named `type` is declared as `{ type: { type: String } }`.
      type: { type: Schema.Types.String, required: true },
      id: Schema.Types.String,
      externalId: Schema.Types.String,
      name: Schema.Types.String,
      email: Schema.Types.String,
      role: Schema.Types.String,
      imageUrl: Schema.Types.String,
      keyLast4: Schema.Types.String,
      createdBy: {
        id: Schema.Types.String,
        name: Schema.Types.String,
        email: Schema.Types.String,
        externalId: Schema.Types.String,
      },
      actingAs: {
        id: Schema.Types.String,
        name: Schema.Types.String,
        email: Schema.Types.String,
        role: Schema.Types.String,
        externalId: Schema.Types.String,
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

/*
 * The log reads newest first, filtered by environment, action, source, actor, resource or IP. Pages are ordered by
 * `occurredAt`, then `_id`, so each index ends with both and no page needs an in-memory sort. The Environment and Actor
 * filters each match either of two fields with an `$or`; MongoDB merges two index scans for it only when neither index
 * is partial, so those indexes cover every event.
 */
auditEventSchema.index({ _organizationId: 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, _environmentId: 1, occurredAt: -1, _id: -1 });
// The Environment filter also finds an organization-wide change by the environments it touched.
auditEventSchema.index({ _organizationId: 1, environmentIds: 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, action: 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, source: 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, 'actor.id': 1, occurredAt: -1, _id: -1 });
// The Actor filter matches a person by their Clerk id too; self-hosted rows have none.
auditEventSchema.index({ _organizationId: 1, 'actor.externalId': 1, occurredAt: -1, _id: -1 });
// The Actor filter finds the other ids of the actors asked for here, by Novu's id and by the Clerk id, without reading
// their history.
auditEventSchema.index({ _organizationId: 1, 'actor.id': 1, 'actor.externalId': 1 });
auditEventSchema.index({ _organizationId: 1, 'actor.externalId': 1, 'actor.id': 1 });
// The Actor filter's kinds without an id, such as Unknown and Novu support.
auditEventSchema.index({ _organizationId: 1, 'actor.type': 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, 'resource.id': 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, ip: 1, occurredAt: -1, _id: -1 });

// A Resource ID filter also finds a workflow by its identifier.
auditEventSchema.index(
  { _organizationId: 1, 'resource.identifier': 1 },
  { partialFilterExpression: { 'resource.identifier': { $exists: true } } }
);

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

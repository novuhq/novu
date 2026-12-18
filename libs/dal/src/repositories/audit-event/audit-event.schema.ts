import mongoose, { Schema } from 'mongoose';
import { schemaOptions } from '../schema-default.options';
import { AuditEventDBModel } from './audit-event.entity';

/** One save of a run, kept in its row; it has an id of its own, so it needs no Mongo `_id`. */
const auditEventSaveSchema = new Schema(
  {
    id: { type: Schema.Types.String, required: true },
    occurredAt: { type: Schema.Types.Date, required: true },
    changes: [Schema.Types.Mixed],
    ip: Schema.Types.String,
    userAgent: Schema.Types.String,
  },
  { _id: false }
);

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
    // Left out when empty, as on every event but one that took in other resources, such as a publish.
    relatedResourceIds: { type: [Schema.Types.String], default: undefined },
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
      role: Schema.Types.String,
      imageUrl: Schema.Types.String,
      keyLast4: Schema.Types.String,
      createdBy: {
        id: Schema.Types.String,
        name: Schema.Types.String,
        email: Schema.Types.String,
      },
      actingAs: {
        id: Schema.Types.String,
        name: Schema.Types.String,
        email: Schema.Types.String,
        role: Schema.Types.String,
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
      bytes: Schema.Types.Number,
      open: Schema.Types.Boolean,
    },
    // Left out when there are none, as on every event but a run of workflow saves.
    saves: { type: [auditEventSaveSchema], default: undefined },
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
 * `occurredAt`, then `_id`, so each index ends with both and no page needs an in-memory sort. The Environment filter
 * matches either of two fields with an `$or`; MongoDB merges two index scans for it only when neither index is
 * partial, so those indexes cover every event.
 */
auditEventSchema.index({ _organizationId: 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, _environmentId: 1, occurredAt: -1, _id: -1 });
// The Environment filter also finds an organization-wide change by the environments it touched.
auditEventSchema.index({ _organizationId: 1, environmentIds: 1, occurredAt: -1, _id: -1 });
// The Resource ID filter also finds an event by the other resources it took in, such as a publish by its workflows.
auditEventSchema.index({ _organizationId: 1, relatedResourceIds: 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, action: 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, source: 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, 'actor.id': 1, occurredAt: -1, _id: -1 });
// The Actor filter's kinds without an id, such as Unknown and Novu support.
auditEventSchema.index({ _organizationId: 1, 'actor.type': 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, 'resource.id': 1, occurredAt: -1, _id: -1 });
auditEventSchema.index({ _organizationId: 1, ip: 1, occurredAt: -1, _id: -1 });

// A Resource ID filter also finds a workflow by its identifier.
auditEventSchema.index(
  { _organizationId: 1, 'resource.identifier': 1 },
  { partialFilterExpression: { 'resource.identifier': { $exists: true } } }
);

/*
 * One open run per workflow and environment: saves sent at the same moment join one row, instead of each opening a row
 * whose values before overlap the others'. A save that can't join ends the run before it opens its own.
 */
auditEventSchema.index(
  { _organizationId: 1, _environmentId: 1, 'resource.id': 1 },
  { unique: true, partialFilterExpression: { 'run.open': true } }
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

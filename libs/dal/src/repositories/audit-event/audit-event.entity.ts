import type {
  AuditActionEnum,
  AuditSourceEnum,
  IAuditEventActor,
  IAuditEventChange,
  IAuditEventResource,
} from '@novu/shared';
import { ChangePropsValueType } from '../../types/helpers';
import { EnvironmentId } from '../environment';
import { OrganizationId } from '../organization';

/** A run of one actor's saves to one workflow or one locale's translation, kept as one row of the audit log. */
export type AuditEventRun = {
  id: string;
  saves: number;
  firstSaveAt: Date;
  lastSaveAt: Date;
  /** Bytes of the changes its saves kept, as JSON, counted as each save joins, so a full row takes no more. */
  bytes?: number;
  /** Set on the one row of a resource and environment that the next save may join; removed once the run ends. */
  open?: true;
};

/** One save of a run, kept in its row with its own id, time, changes and origin. */
export type AuditEventSave = {
  /** The save's own id, which its audit webhook carries. */
  id: string;
  occurredAt: Date;
  changes: IAuditEventChange[];
  ip?: string;
  userAgent?: string;
};

/**
 * The record of one config or access change in an organization: who made it, from where, when, and what
 * changed. A run of workflow or translation saves is one row, updated in place while the run
 * lasts.
 */
export class AuditEventEntity {
  _id: string;

  _organizationId: OrganizationId;

  /** Missing for organization-wide events, such as sign-ins, members and billing. */
  _environmentId?: EnvironmentId;

  /** The environment's name at the time. */
  environmentName?: string;

  /** The environments an organization-wide change touched, such as those whose value of a variable it changed. */
  environmentIds?: EnvironmentId[];

  /**
   * Ids of other resources the change took in, such as each workflow a publish changed, so the Resource ID filter finds
   * the event under each. For search only: never in the read API or an audit webhook.
   */
  relatedResourceIds?: string[];

  action: AuditActionEnum;

  actor: IAuditEventActor;

  source: AuditSourceEnum;

  resource: IAuditEventResource;

  /**
   * Only the fields an update changed; empty for a create or a delete. Empty too for a run whose saves are kept: each
   * save keeps its own, and the run's net change is worked out from them when read.
   */
  changes: IAuditEventChange[];

  /**
   * For a run of saves, each save, in the order they were made. Rows recorded before saves were kept have
   * none.
   */
  saves?: AuditEventSave[];

  /** Facts specific to the action, such as the role an invite gives. */
  details?: Record<string, unknown>;

  run?: AuditEventRun;

  ip?: string;

  userAgent?: string;

  /** Set for changes reported by something that may report them twice, so a repeat records nothing. */
  idempotencyKey?: string;

  /** When the change happened; for a run of saves, its first save, which stays the row's place in the log. */
  occurredAt: Date;

  /** When the event is deleted, 12 months after it happened; for a run of saves, after its last save. */
  expireAt: Date;

  createdAt: string;

  updatedAt: string;
}

/** A row of the audit log as the list reads it: the event without what changed, which only the drawer shows. */
export type AuditEventSummaryEntity = Omit<AuditEventEntity, 'changes' | 'saves'>;

export type AuditEventDBModel = ChangePropsValueType<AuditEventEntity, '_environmentId' | '_organizationId'>;

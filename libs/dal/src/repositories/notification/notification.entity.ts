import {
  DeliveryLifecycleEventType,
  ISubscribersDefine,
  SeverityLevelEnum,
  StatelessControls,
  StepTypeEnum,
  TriggerOverrides,
} from '@novu/shared';

import type { ChangePropsValueType } from '../../types/helpers';
import type { EnvironmentId } from '../environment';
import { NotificationTemplateEntity } from '../notification-template';
import type { OrganizationId } from '../organization';

export interface TopicPreferenceEvaluation {
  condition?: Record<string, unknown>;
  result: boolean;
  subscriptionIdentifier: string;
}

export type NotificationTopic = {
  _topicId: string;
  topicKey: string;
  preferenceEvaluation?: TopicPreferenceEvaluation;
};

export type TerminalWorkflowStatusEvent = 'workflow_run_status_completed' | 'workflow_run_status_error';

export class NotificationEntity {
  _id: string;

  _templateId: string;

  _environmentId: EnvironmentId;

  _organizationId: OrganizationId;

  _subscriberId: string;

  topics: NotificationTopic[];

  transactionId: string;

  template?: NotificationTemplateEntity;

  channels?: StepTypeEnum[];

  _digestedNotificationId?: string;

  /*
   * This is a field that is used to define the subscriber that will receive the notification.
   * This field simplifies metric retrieval by associating external subscriber data, such as subscriberId.
   */
  // biome-ignore lint/suspicious/noExplicitAny: stored as Schema.Types.Mixed, mirrors the trigger `to` as sent
  to?: ISubscribersDefine | any;

  // biome-ignore lint/suspicious/noExplicitAny: stored as Schema.Types.Mixed, the trigger payload is user-defined JSON
  payload?: any;

  /*
   * Trigger overrides of the workflow run. Jobs written under overrides-dedup
   * do not carry their own copy and resolve them from here.
   */
  overrides?: TriggerOverrides;

  /**
   * The organization's sensitive fields when the run started, saved only in Production while Filter is on. The run is
   * filtered with this list for its whole life; a run without it is never filtered.
   */
  sensitiveFields?: string[];

  createdAt?: string;
  updatedAt?: string;
  tags?: string[];
  controls?: StatelessControls;
  severity?: SeverityLevelEnum;
  critical?: boolean;
  contextKeys?: string[];
  lastEmittedDeliveryEvent?: DeliveryLifecycleEventType;
  lastEmittedWorkflowStatusEvent?: TerminalWorkflowStatusEvent;
}

export type NotificationDBModel = ChangePropsValueType<
  NotificationEntity,
  '_environmentId' | '_organizationId' | '_templateId' | '_subscriberId'
>;

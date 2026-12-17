import { SeverityLevelEnum } from '../../consts';
import { ChannelTypeEnum, ISubscriber } from '../../types';
import type { RedactionNote } from '../../utils/data-privacy/redaction';
import { IExecutionDetail } from '../execution-details';
import { IJob as IJobBase } from '../job';
import { INotificationTemplate } from '../notification-template';

export interface IActivityJob extends IJobBase {
  executionDetails: IExecutionDetail[];
}

export interface IActivity {
  _id: string;
  _templateId: string;
  _environmentId: string;
  _organizationId: string;
  _subscriberId: string;
  _digestedNotificationId?: string;
  topics?: { _topicId: string; topicKey: string }[];
  transactionId: string;
  channels: ChannelTypeEnum[];
  to: {
    subscriberId: string;
  };
  payload: Record<string, unknown>;
  /** Trigger overrides of the run, as stored on its notification; also present when it has no jobs. */
  overrides?: Record<string, unknown>;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  template?: Pick<INotificationTemplate, '_id' | 'name' | 'triggers' | 'origin'>;
  subscriber?: Pick<ISubscriber, '_id' | 'subscriberId' | 'firstName' | 'lastName'>;
  jobs: IActivityJob[];
  severity?: SeverityLevelEnum;
  critical?: boolean;
  contextKeys?: string[];
  /** Present when values were hidden or filtered. */
  redaction?: RedactionNote;
}

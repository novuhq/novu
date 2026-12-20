import type { ChangePropsValueType } from '../../types/helpers';
import type { EnvironmentId } from '../environment';
import type { OrganizationId } from '../organization';

export class NovuIntegrationUsageEntity {
  /** `<environmentId>:<providerId>:<yyyy-MM>`, so one counter per environment, provider and month. */
  _id: string;

  _environmentId: EnvironmentId;

  _organizationId: OrganizationId;

  providerId: string;

  channel: string;

  period: string;

  count: number;

  expireAt: Date;

  createdAt: string;

  updatedAt: string;
}

export type NovuIntegrationUsageDBModel = ChangePropsValueType<
  NovuIntegrationUsageEntity,
  '_environmentId' | '_organizationId'
>;

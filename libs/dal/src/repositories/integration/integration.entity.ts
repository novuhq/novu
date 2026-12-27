import {
  ChannelTypeEnum,
  IConfigurations,
  ICredentials,
  IIntegrationVerificationError,
  InboxTheme,
  IntegrationKindEnum,
} from '@novu/shared';
import { ChangePropsValueType } from '../../types/helpers';
import type { EnvironmentId } from '../environment';
import { StepFilter } from '../notification-template';
import type { OrganizationId } from '../organization';

export type ICredentialsEntity = ICredentials;

export type ConfigConfigurationEntity = IConfigurations;

export interface IProvisioningState {
  status: 'pending' | 'ready' | 'failed';
  startedAt?: string;
  completedAt?: string;
  errorMessage?: string;
  /** Internal Teams app catalog ID returned by Graph POST /appCatalogs/teamsApps. Used to build the add-to-Teams deep link. */
  teamsAppCatalogId?: string;
}

export class IntegrationEntity {
  _id: string;

  _environmentId: EnvironmentId;

  _organizationId: OrganizationId;

  providerId: string;

  channel?: ChannelTypeEnum;

  /** Distinguishes delivery integrations from agent-runtime integrations. Defaults to 'delivery'. */
  kind?: IntegrationKindEnum;

  credentials: ICredentialsEntity;

  configurations?: ConfigConfigurationEntity;

  provisioning?: IProvisioningState;

  active: boolean;

  name: string;

  identifier: string;

  priority: number;

  primary: boolean;

  deleted: boolean;

  deletedAt?: string;

  deletedBy?: string;

  conditions?: StepFilter[];

  /**
   * Opaque JSONLogic blob. Typed as `object` rather than `Record<string, unknown>` so mongoose
   * does not derive `rules.${string}` projection paths, which would break array-of-field
   * projections on this repository.
   */
  rules?: object | null;

  connected?: boolean;

  /**
   * In-App only: the app session that set `connected`. Saved once, with `connected`, so the agent setup knows which
   * subscriber the user's own app shows and where that app runs.
   */
  firstConnection?: {
    /** The subscriber id the app gave `<Inbox />`. */
    subscriberId: string;
    _subscriberId: string;
    /** The origin of the app, for example `http://localhost:3000`. */
    origin?: string;
    /** The context keys of that session, for example `tenant:acme`. The Inbox shows only messages with the same keys. */
    contextKeys?: string[];
    /** When the session connected. Absent for a connection from before Novu saved it. */
    connectedAt?: Date;
    /** The look of that app's Inbox, as the app reported it after it connected. */
    theme?: InboxTheme;
  };

  /** Set by "Verify integration" when the provider rejects the saved credentials; removed once they pass or change. */
  verificationError?: IIntegrationVerificationError;

  _parentId?: string;
}

export type IntegrationDBModel = ChangePropsValueType<IntegrationEntity, '_environmentId' | '_organizationId'>;

export type ProviderCount = {
  providerId: string;
  count: number;
};

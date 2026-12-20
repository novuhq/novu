import {
  GetPreferences,
  GetSubscriberTemplatePreference,
  InMemoryLRUCacheService,
  UpsertPreferences,
  UpsertUserWorkflowPreferencesCommand,
} from '@novu/application-generic';
import { PreferencesEntity } from '@novu/dal';
import {
  buildWorkflowPreferences,
  IPreferenceChannels,
  PreferenceLevelEnum,
  PreferencesTypeEnum,
  SeverityLevelEnum,
  StepTypeEnum,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { SendMessageCommand } from '../../../../../../worker/src/app/workflow/usecases/send-message/send-message.command';
import { SendMessage } from '../../../../../../worker/src/app/workflow/usecases/send-message/send-message.usecase';
import { SendMessageStatus } from '../../../../../../worker/src/app/workflow/usecases/send-message/send-message-type.usecase';
import { InboxController } from '../../../inbox/inbox.controller';
import { UpdatePreferencesCommand } from '../../../inbox/usecases/update-preferences/update-preferences.command';
import { UpdatePreferences } from '../../../inbox/usecases/update-preferences/update-preferences.usecase';
import { GetSubscriberGlobalPreferenceCommand } from '../get-subscriber-global-preference/get-subscriber-global-preference.command';
import { GetSubscriberGlobalPreference } from '../get-subscriber-global-preference/get-subscriber-global-preference.usecase';
import { GetSubscriberPreferenceCommand } from './get-subscriber-preference.command';
import { GetSubscriberPreference } from './get-subscriber-preference.usecase';

const ENVIRONMENT_ID = '507f1f77bcf86cd799439011';
const ORGANIZATION_ID = '507f1f77bcf86cd799439012';
const SUBSCRIBER_INTERNAL_ID = '507f1f77bcf86cd799439013';
const TEMPLATE_ID = '507f1f77bcf86cd799439014';
const USER_ID = '507f1f77bcf86cd799439015';
const SUBSCRIBER_ID = 'inbox-subscriber';
const WORKFLOW_IDENTIFIER = 'weekly-digest';

const DELIVERY_CHANNELS = [
  StepTypeEnum.EMAIL,
  StepTypeEnum.SMS,
  StepTypeEnum.IN_APP,
  StepTypeEnum.CHAT,
  StepTypeEnum.PUSH,
] as const;

/**
 * Same rule the worker uses before it calls a channel sender.
 * A preference authorizes delivery only when the workflow is enabled and that channel is on.
 */
function deliveryIsAllowed(preference: { enabled: boolean; channels?: IPreferenceChannels }, channel: string): boolean {
  const workflowPreferred = preference.enabled;
  const channelPreferred = Object.keys(preference.channels || {}).some(
    (channelKey) => channelKey === channel && preference.channels?.[channel]
  );

  return workflowPreferred && channelPreferred;
}

type StoredPreference = PreferencesEntity & { _id: string };

/**
 * Stores preference documents the way PreferencesRepository.create / findOne / findForComputation
 * return them: the fields written by UpsertPreferences, with equality and `$in` filters.
 */
class MemoryPreferencesRepository {
  private rows: StoredPreference[] = [];

  buildContextExactMatchQuery(
    contextKeys?: string[],
    options?: { enabled?: boolean; strictEmpty?: boolean }
  ): Record<string, unknown> {
    const { enabled = true, strictEmpty = false } = options ?? {};

    if (!enabled) {
      return {};
    }

    if (contextKeys === undefined || contextKeys.length === 0) {
      if (strictEmpty) {
        return { contextKeys: [] };
      }

      return {
        $or: [{ contextKeys: { $exists: false } }, { contextKeys: [] }],
      };
    }

    const sortedKeys = [...contextKeys].sort();

    return {
      contextKeys: { $all: sortedKeys, $size: sortedKeys.length },
    };
  }

  async create(data: Record<string, unknown>): Promise<StoredPreference> {
    // Mongo persists plain JSON. PreferencesEntity has no nested class-transformer types,
    // so a document read back is a plain object, matching toEntity(JSON.parse(JSON.stringify(data))).
    const row = {
      _id: `pref-${this.rows.length + 1}`,
      ...JSON.parse(JSON.stringify(data)),
    } as StoredPreference;
    this.rows.push(row);

    return row;
  }

  async findOne(query: Record<string, unknown>): Promise<StoredPreference | null> {
    return this.rows.find((row) => matches(row, query)) ?? null;
  }

  async findForComputation(query: Record<string, unknown>): Promise<StoredPreference[]> {
    return this.rows.filter((row) => matches(row, query));
  }

  async update(
    query: Record<string, unknown>,
    update: { $set?: Record<string, unknown>; $unset?: Record<string, unknown> }
  ): Promise<void> {
    for (const row of this.rows) {
      if (!matches(row, query)) {
        continue;
      }

      if (update.$set) {
        Object.assign(row, update.$set);
      }

      for (const path of Object.keys(update.$unset ?? {})) {
        const segments = path.split('.');
        let parent: Record<string, unknown> = row as unknown as Record<string, unknown>;

        for (const segment of segments.slice(0, -1)) {
          const next = parent[segment];
          if (!next || typeof next !== 'object') {
            parent = {};
            break;
          }
          parent = next as Record<string, unknown>;
        }

        delete parent[segments[segments.length - 1]];
      }
    }
  }
}

function matches(row: StoredPreference, query: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(query)) {
    if (key === '$or' && Array.isArray(expected)) {
      if (!expected.some((branch) => matches(row, branch as Record<string, unknown>))) {
        return false;
      }

      continue;
    }

    if (key === '$and' && Array.isArray(expected)) {
      if (!expected.every((branch) => matches(row, branch as Record<string, unknown>))) {
        return false;
      }

      continue;
    }

    const actual = (row as unknown as Record<string, unknown>)[key];

    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      const operator = expected as { $in?: unknown[]; $exists?: boolean; $all?: unknown[]; $size?: number };

      if (operator.$in) {
        if (!operator.$in.map(String).includes(String(actual))) {
          return false;
        }

        continue;
      }

      if (operator.$exists !== undefined) {
        if ((actual !== undefined) !== operator.$exists) {
          return false;
        }

        continue;
      }

      if (operator.$all && operator.$size !== undefined) {
        if (!Array.isArray(actual) || actual.length !== operator.$size) {
          return false;
        }

        if (!operator.$all.every((item) => (actual as unknown[]).includes(item))) {
          return false;
        }

        continue;
      }
    }

    if (actual !== expected) {
      return false;
    }
  }

  return true;
}

function workflowTemplate(readOnly = false) {
  return {
    _id: TEMPLATE_ID,
    name: 'Weekly digest',
    critical: readOnly,
    tags: [],
    severity: SeverityLevelEnum.NONE,
    triggers: [{ identifier: WORKFLOW_IDENTIFIER, type: 'event', variables: [] }],
    preferenceSettings: {
      email: true,
      sms: true,
      in_app: true,
      chat: true,
      push: true,
    },
    steps: DELIVERY_CHANNELS.map((type) => ({
      active: true,
      template: { type },
    })),
  };
}

function subscriber() {
  return {
    _id: SUBSCRIBER_INTERNAL_ID,
    subscriberId: SUBSCRIBER_ID,
  };
}

describe('subscriber opt-out is honored when only all.enabled is turned off', () => {
  const featureFlagsService = { getFlag: sinon.stub().resolves(false) };
  let preferencesRepository: MemoryPreferencesRepository;
  let getPreferences: GetPreferences;
  let getSubscriberTemplatePreference: GetSubscriberTemplatePreference;
  let getSubscriberPreference: GetSubscriberPreference;
  let getSubscriberGlobalPreference: GetSubscriberGlobalPreference;
  let updatePreferences: UpdatePreferences;

  beforeEach(async () => {
    preferencesRepository = new MemoryPreferencesRepository();
    getPreferences = new GetPreferences(
      preferencesRepository as never,
      featureFlagsService as never,
      new InMemoryLRUCacheService(featureFlagsService as never)
    );
    getSubscriberTemplatePreference = new GetSubscriberTemplatePreference(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      getPreferences
    );
    getSubscriberPreference = new GetSubscriberPreference(
      {} as never,
      {} as never,
      preferencesRepository as never,
      featureFlagsService as never,
      new InMemoryLRUCacheService(featureFlagsService as never),
      getPreferences
    );
    getSubscriberGlobalPreference = new GetSubscriberGlobalPreference({} as never, getPreferences, {} as never);

    const upsertPreferences = new UpsertPreferences(preferencesRepository as never, featureFlagsService as never);
    await upsertPreferences.upsertUserWorkflowPreferences(
      UpsertUserWorkflowPreferencesCommand.create({
        environmentId: ENVIRONMENT_ID,
        organizationId: ORGANIZATION_ID,
        templateId: TEMPLATE_ID,
        userId: USER_ID,
        preferences: buildWorkflowPreferences({
          all: { enabled: true, readOnly: false },
        }),
      })
    );

    updatePreferences = new UpdatePreferences(
      { findBySubscriberId: async () => subscriber() } as never,
      getSubscriberGlobalPreference,
      getSubscriberTemplatePreference,
      upsertPreferences,
      { execute: async () => workflowTemplate() } as never,
      { execute: sinon.stub().resolves() } as never,
      {} as never,
      preferencesRepository as never,
      featureFlagsService as never
    );
  });

  it('does not deliver email, sms, chat, push, or in-app after the inbox turns a non-critical workflow off', async () => {
    const controller = Object.assign(Object.create(InboxController.prototype), {
      updatePreferencesUsecase: updatePreferences,
    }) as InboxController;
    const inboxPreference = await controller.updateWorkflowPreference(
      {
        _organizationId: ORGANIZATION_ID,
        subscriberId: SUBSCRIBER_ID,
        _environmentId: ENVIRONMENT_ID,
        contextKeys: [],
      } as never,
      WORKFLOW_IDENTIFIER,
      { enabled: false } as never
    );

    for (const channel of DELIVERY_CHANNELS) {
      const delivery = await deliver(getSubscriberTemplatePreference, channel);

      expect(delivery.status, `${channel} step was delivered after the workflow was turned off`).to.equal(
        SendMessageStatus.SKIPPED
      );
      expect(delivery.sender.called, `${channel} sender ran after the workflow was turned off`).to.equal(false);
    }

    for (const channel of DELIVERY_CHANNELS) {
      expect(deliveryIsAllowed(inboxPreference, channel), `inbox response still authorizes ${channel}`).to.equal(false);
    }

    const listed = await getSubscriberPreference.execute(
      GetSubscriberPreferenceCommand.create({
        environmentId: ENVIRONMENT_ID,
        organizationId: ORGANIZATION_ID,
        subscriberId: SUBSCRIBER_ID,
        includeInactiveChannels: false,
        subscriber: subscriber() as never,
        workflowList: [workflowTemplate() as never],
      })
    );

    expect(listed).to.have.length(1);

    for (const channel of DELIVERY_CHANNELS) {
      expect(deliveryIsAllowed(listed[0].preference, channel), `workflow list still authorizes ${channel}`).to.equal(
        false
      );
    }
  });

  it('does not deliver after notifications are turned off globally while channel switches stay on', async () => {
    const upsertPreferences = new UpsertPreferences(preferencesRepository as never, featureFlagsService as never);
    await upsertPreferences.upsertSubscriberGlobalPreferences({
      environmentId: ENVIRONMENT_ID,
      organizationId: ORGANIZATION_ID,
      _subscriberId: SUBSCRIBER_INTERNAL_ID,
      returnPreference: false,
      preferences: {
        all: { enabled: false },
        channels: {
          email: { enabled: true },
          sms: { enabled: true },
          in_app: { enabled: true },
          chat: { enabled: true },
          push: { enabled: true },
        },
      },
    } as never);

    const globalPreference = await getSubscriberGlobalPreference.execute(
      GetSubscriberGlobalPreferenceCommand.create({
        environmentId: ENVIRONMENT_ID,
        organizationId: ORGANIZATION_ID,
        subscriberId: SUBSCRIBER_ID,
        includeInactiveChannels: false,
        subscriber: subscriber() as never,
        workflowList: [workflowTemplate() as never],
      })
    );

    for (const channel of DELIVERY_CHANNELS) {
      const delivery = await deliver(getSubscriberTemplatePreference, channel);

      expect(delivery.status, `${channel} step was delivered after global opt-out`).to.equal(SendMessageStatus.SKIPPED);
      expect(delivery.sender.called, `${channel} sender ran after global opt-out`).to.equal(false);
    }

    for (const channel of DELIVERY_CHANNELS) {
      expect(
        deliveryIsAllowed(globalPreference.preference, channel),
        `global preference still authorizes ${channel}`
      ).to.equal(false);
    }
  });

  it('still delivers a read-only workflow after the subscriber turns it off', async () => {
    const upsertPreferences = new UpsertPreferences(preferencesRepository as never, featureFlagsService as never);
    await upsertPreferences.upsertSubscriberWorkflowPreferences({
      environmentId: ENVIRONMENT_ID,
      organizationId: ORGANIZATION_ID,
      _subscriberId: SUBSCRIBER_INTERNAL_ID,
      templateId: TEMPLATE_ID,
      returnPreference: false,
      preferences: {
        all: { enabled: false },
        channels: {},
      },
    } as never);

    const readOnlyWorkflow = workflowTemplate(true);
    const storedUserPreference = await preferencesRepository.findOne({
      _environmentId: ENVIRONMENT_ID,
      _organizationId: ORGANIZATION_ID,
      _templateId: TEMPLATE_ID,
      type: PreferencesTypeEnum.USER_WORKFLOW,
    });
    storedUserPreference!.preferences = buildWorkflowPreferences({
      all: { enabled: true, readOnly: true },
    });

    const delivery = await deliver(getSubscriberTemplatePreference, StepTypeEnum.EMAIL, readOnlyWorkflow);

    expect(delivery.status).to.equal(SendMessageStatus.SUCCESS);
    expect(delivery.sender.calledOnce).to.equal(true);
  });

  it('still skips a channel the subscriber turned off directly', async () => {
    await updatePreferences.execute(
      UpdatePreferencesCommand.create({
        organizationId: ORGANIZATION_ID,
        subscriberId: SUBSCRIBER_ID,
        environmentId: ENVIRONMENT_ID,
        level: PreferenceLevelEnum.TEMPLATE,
        workflowIdOrIdentifier: WORKFLOW_IDENTIFIER,
        includeInactiveChannels: false,
        email: false,
        subscriber: subscriber() as never,
        workflow: workflowTemplate() as never,
      })
    );

    const delivery = await deliver(getSubscriberTemplatePreference, StepTypeEnum.EMAIL);

    expect(delivery.status).to.equal(SendMessageStatus.SKIPPED);
    expect(delivery.sender.called).to.equal(false);
  });
});

async function deliver(
  getSubscriberTemplatePreference: GetSubscriberTemplatePreference,
  channel: StepTypeEnum,
  template: ReturnType<typeof workflowTemplate> = workflowTemplate()
) {
  const sender = { execute: sinon.stub().resolves({ status: SendMessageStatus.SUCCESS }) };
  const senders = {
    [StepTypeEnum.EMAIL]: sender,
    [StepTypeEnum.SMS]: sender,
    [StepTypeEnum.IN_APP]: sender,
    [StepTypeEnum.CHAT]: sender,
    [StepTypeEnum.PUSH]: sender,
  };
  const usecase = Object.assign(Object.create(SendMessage.prototype), {
    sendMessageEmail: senders[StepTypeEnum.EMAIL],
    sendMessageSms: senders[StepTypeEnum.SMS],
    sendMessageInApp: senders[StepTypeEnum.IN_APP],
    sendMessageChat: senders[StepTypeEnum.CHAT],
    sendMessagePush: senders[StepTypeEnum.PUSH],
    sendMessageTool: { execute: sinon.stub().resolves({ status: SendMessageStatus.SUCCESS }) },
    createExecutionDetails: { execute: sinon.stub().resolves() },
    getSubscriberTemplatePreferenceUsecase: getSubscriberTemplatePreference,
    conditionsFilter: { filter: sinon.stub().resolves({ passed: true, conditions: [] }) },
    subscriberRepository: { findOne: sinon.stub().resolves(subscriber()) },
    tenantRepository: { findOne: sinon.stub().resolves(null) },
    analyticsService: { mixpanelTrack: sinon.stub() },
    contextRepository: { findByKeys: sinon.stub().resolves([]) },
    environmentVariableRepository: { findByEnvironment: sinon.stub().resolves([]) },
    environmentRepository: {
      findByIdAndOrganization: sinon.stub().resolves({ _id: ENVIRONMENT_ID, name: 'Production', type: 'prod' }),
    },
    executeBridgeJob: { execute: sinon.stub().resolves({ outputs: {}, options: {} }) },
    inMemoryLRUCacheService: {
      get: (_store: unknown, _key: string, fetch: () => Promise<unknown>) => fetch(),
    },
    createStepConditionEvaluationDetail: { execute: sinon.stub().resolves() },
    featureFlagsService: { getFlag: sinon.stub().resolves(false) },
  }) as SendMessage;

  const job = {
    _id: 'job-id',
    _environmentId: ENVIRONMENT_ID,
    _organizationId: ORGANIZATION_ID,
    _subscriberId: SUBSCRIBER_INTERNAL_ID,
    _templateId: TEMPLATE_ID,
    _notificationId: '507f1f77bcf86cd799439016',
    subscriberId: SUBSCRIBER_ID,
    transactionId: 'transaction-id',
    identifier: WORKFLOW_IDENTIFIER,
    type: channel,
    contextKeys: [],
    step: {
      _id: 'step-id',
      stepId: `${channel}-step`,
      filters: [],
      template: { type: channel },
    },
  };

  const command = {
    identifier: WORKFLOW_IDENTIFIER,
    payload: {},
    overrides: {},
    step: job.step,
    transactionId: job.transactionId,
    notificationId: job._notificationId,
    _templateId: TEMPLATE_ID,
    environmentId: ENVIRONMENT_ID,
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
    subscriberId: SUBSCRIBER_ID,
    _subscriberId: SUBSCRIBER_INTERNAL_ID,
    jobId: job._id,
    job,
    tags: [],
    contextKeys: [],
    workflow: template,
    subscriber: subscriber(),
  } as unknown as SendMessageCommand;

  const status = await usecase.execute(command);

  return { status: status.status, sender: sender.execute };
}

import { ChannelTypeEnum, EmailProviderIdEnum, SmsProviderIdEnum, SubscriberSourceEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { SubscriberJobBoundCommand } from './subscriber-job-bound.command';
import { SubscriberJobBound } from './subscriber-job-bound.usecase';

const ENVIRONMENT_ID = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const ORGANIZATION_ID = 'aaaaaaaaaaaaaaaaaaaaaaa2';
const USER_ID = 'aaaaaaaaaaaaaaaaaaaaaaa3';
const WORKFLOW_ID = 'aaaaaaaaaaaaaaaaaaaaaaa4';
const SUBSCRIBER_ID = 'aaaaaaaaaaaaaaaaaaaaaaa5';

describe('SubscriberJobBound', () => {
  function buildUsecase(options?: {
    steps?: Array<{ template?: { type?: string } }>;
    integrations?: Array<{ providerId: string; channel: string; primary?: boolean }>;
  }) {
    const createNotificationJobs = { execute: sinon.stub().resolves([]) };
    const storeSubscriberJobs = { execute: sinon.stub().resolves() };
    const createOrUpdateSubscriberUsecase = {
      execute: sinon.stub().resolves({ _id: SUBSCRIBER_ID, subscriberId: 'external-subscriber-1' }),
    };
    const getPreferences = { safeExecute: sinon.stub().resolves({ preferences: { all: { readOnly: false } } }) };
    const inMemoryLRUCacheService = {
      get: sinon.stub().resolves({
        _id: WORKFLOW_ID,
        name: 'Test workflow',
        steps: options?.steps ?? [],
        triggers: [],
      }),
    };
    const logger = { setContext: sinon.stub(), assign: sinon.stub(), error: sinon.stub(), warn: sinon.stub() };
    const triggerAttachmentsService = { releaseReader: sinon.stub().resolves() };

    const usecase = new SubscriberJobBound(
      storeSubscriberJobs as never,
      createNotificationJobs as never,
      createOrUpdateSubscriberUsecase as never,
      { find: sinon.stub().resolves(options?.integrations ?? []) } as never,
      {} as never,
      logger as never,
      { mixpanelTrack: sinon.stub() } as never,
      {} as never,
      getPreferences as never,
      {} as never,
      {} as never,
      inMemoryLRUCacheService as never,
      {} as never,
      triggerAttachmentsService as never
    );

    return { usecase, createNotificationJobs, createOrUpdateSubscriberUsecase, triggerAttachmentsService };
  }

  function buildCommand(overrides: Partial<SubscriberJobBoundCommand> = {}): SubscriberJobBoundCommand {
    return {
      environmentId: ENVIRONMENT_ID,
      organizationId: ORGANIZATION_ID,
      userId: USER_ID,
      transactionId: 'tx_1',
      identifier: 'test-workflow',
      payload: {},
      overrides: {},
      contextKeys: [],
      templateId: WORKFLOW_ID,
      subscriber: { subscriberId: 'external-subscriber-1' },
      _subscriberSource: SubscriberSourceEnum.SINGLE,
      ...overrides,
    } as SubscriberJobBoundCommand;
  }

  afterEach(() => {
    sinon.restore();
  });

  it('forwards the stamp so notification job creation increments the usage counter', async () => {
    const { usecase, createNotificationJobs } = buildUsecase();

    await usecase.execute(buildCommand({ incrementUsageInWorker: true }));

    expect(createNotificationJobs.execute.calledOnce).to.equal(true);
    expect(createNotificationJobs.execute.firstCall.args[0].incrementUsageInWorker).to.equal(true);
  });

  it('leaves the stamp unset for jobs already counted at enqueue', async () => {
    const { usecase, createNotificationJobs } = buildUsecase();

    await usecase.execute(buildCommand());

    expect(createNotificationJobs.execute.calledOnce).to.equal(true);
    expect(createNotificationJobs.execute.firstCall.args[0].incrementUsageInWorker).to.equal(undefined);
  });

  it('reports a subscriber that gets no workflow chain as done with the trigger attachments', async () => {
    const { usecase, createNotificationJobs, createOrUpdateSubscriberUsecase, triggerAttachmentsService } =
      buildUsecase();
    createOrUpdateSubscriberUsecase.execute.resolves(null);
    const attachments = [{ name: 'logo.png', storagePath: `${ORGANIZATION_ID}/${ENVIRONMENT_ID}/random-id/logo.png` }];

    await usecase.execute(buildCommand({ payload: { attachments } }));

    expect(createNotificationJobs.execute.called).to.equal(false);
    sinon.assert.calledOnceWithExactly(
      triggerAttachmentsService.releaseReader,
      { organizationId: ORGANIZATION_ID, environmentId: ENVIRONMENT_ID, transactionId: 'tx_1', attachments },
      'subscriber:external-subscriber-1'
    );
  });

  it('leaves the trigger attachments to the workflow chain when one is created', async () => {
    const { usecase, triggerAttachmentsService } = buildUsecase();

    await usecase.execute(buildCommand());

    sinon.assert.notCalled(triggerAttachmentsService.releaseReader);
  });

  it('attributes the email job to the primary provider when Novu Email is also active', async () => {
    const { usecase, createNotificationJobs } = buildUsecase({
      steps: [{ template: { type: ChannelTypeEnum.EMAIL } }],
      integrations: [
        { providerId: EmailProviderIdEnum.Novu, channel: ChannelTypeEnum.EMAIL, primary: false },
        { providerId: EmailProviderIdEnum.Postmark, channel: ChannelTypeEnum.EMAIL, primary: true },
      ],
    });

    await usecase.execute(buildCommand());

    expect(createNotificationJobs.execute.firstCall.args[0].templateProviderIds[ChannelTypeEnum.EMAIL]).to.equal(
      EmailProviderIdEnum.Postmark
    );
  });

  it('keeps Novu Email when it is still the primary integration', async () => {
    const { usecase, createNotificationJobs } = buildUsecase({
      steps: [{ template: { type: ChannelTypeEnum.EMAIL } }],
      integrations: [
        { providerId: EmailProviderIdEnum.Postmark, channel: ChannelTypeEnum.EMAIL, primary: false },
        { providerId: EmailProviderIdEnum.Novu, channel: ChannelTypeEnum.EMAIL, primary: true },
      ],
    });

    await usecase.execute(buildCommand());

    expect(createNotificationJobs.execute.firstCall.args[0].templateProviderIds[ChannelTypeEnum.EMAIL]).to.equal(
      EmailProviderIdEnum.Novu
    );
  });

  it('keeps the first active provider when the channel has no primary integration', async () => {
    const { usecase, createNotificationJobs } = buildUsecase({
      steps: [{ template: { type: ChannelTypeEnum.SMS } }],
      integrations: [
        { providerId: SmsProviderIdEnum.Novu, channel: ChannelTypeEnum.SMS, primary: false },
        { providerId: SmsProviderIdEnum.Twilio, channel: ChannelTypeEnum.SMS, primary: false },
      ],
    });

    await usecase.execute(buildCommand());

    expect(createNotificationJobs.execute.firstCall.args[0].templateProviderIds[ChannelTypeEnum.SMS]).to.equal(
      SmsProviderIdEnum.Novu
    );
  });
});

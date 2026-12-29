import { AgentSetupStepEnum, ChannelTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';

import type { AgentSetupReports } from '../../services/agent-setup-reports.service';
import { GetAgentSetupProgressCommand } from './get-agent-setup-progress.command';
import { GetAgentSetupProgress } from './get-agent-setup-progress.usecase';

describe('GetAgentSetupProgress', () => {
  const command = GetAgentSetupProgressCommand.create({ organizationId: 'org-1', environmentId: 'env-1' });

  function makeUsecase(
    data: {
      reports?: AgentSetupReports;
      workflows?: { name: string; identifier: string; createdAt: string }[];
      inboxLoaded?: boolean;
      firstConnection?: { subscriberId: string; _subscriberId: string; origin?: string; contextKeys?: string[] };
      firstMessageAt?: string;
      firstMessage?: { createdAt: string; templateIdentifier?: string; subject?: string; content?: unknown };
      newestSubscriberId?: string;
      /** The record the saved subscriber id has now, when it is not the saved one. */
      currentSubscriberInternalId?: string;
    } = {}
  ) {
    const reports = { get: sinon.stub().resolves(data.reports ?? { steps: {} }) };
    const notificationTemplateRepository = {
      find: sinon.stub().resolves(
        (data.workflows ?? []).map((workflow) => ({
          name: workflow.name,
          triggers: [{ identifier: workflow.identifier }],
          createdAt: workflow.createdAt,
        }))
      ),
    };
    const integrationRepository = {
      findOne: sinon
        .stub()
        .resolves(
          data.inboxLoaded || data.firstConnection
            ? { _id: 'integration-1', firstConnection: data.firstConnection }
            : null
        ),
    };
    const firstMessage = data.firstMessage ?? (data.firstMessageAt ? { createdAt: data.firstMessageAt } : undefined);
    const messageRepository = {
      find: sinon.stub().resolves(firstMessage ? [firstMessage] : []),
      // Stands in for the repository's exact match, which is what the Inbox uses.
      buildContextExactMatchQuery: sinon.stub().callsFake((contextKeys: string[]) => ({ exactMatchFor: contextKeys })),
    };
    const subscriberRepository = {
      findOne: sinon
        .stub()
        .resolves(data.currentSubscriberInternalId ? { _id: data.currentSubscriberInternalId } : null),
      find: sinon
        .stub()
        .resolves(data.newestSubscriberId ? [{ _id: 'newest-internal', subscriberId: data.newestSubscriberId }] : []),
    };

    const usecase = new GetAgentSetupProgress(
      reports as any,
      notificationTemplateRepository as any,
      integrationRepository as any,
      messageRepository as any,
      subscriberRepository as any
    );

    return {
      usecase,
      reports,
      notificationTemplateRepository,
      integrationRepository,
      messageRepository,
      subscriberRepository,
    };
  }

  function statuses(progress: { steps: { id: string; status: string }[] }) {
    return Object.fromEntries(progress.steps.map((step) => [step.id, step.status]));
  }

  it('shows every step pending, and the first one as current, before the agent did anything', async () => {
    const progress = await makeUsecase().usecase.execute(command);

    expect(progress.steps.map((step) => step.id)).to.deep.equal([
      'signed-in',
      'events-found',
      'workflows-created',
      'inbox-added',
      'inbox-loaded',
      'first-notification',
    ]);
    expect(progress.steps.every((step) => step.status === 'pending')).to.equal(true);
    expect(progress.currentStep).to.equal(AgentSetupStepEnum.SIGNED_IN);
    expect(progress.workflows).to.deep.equal([]);
    expect(progress.lastActivityAt).to.equal(undefined);
  });

  it('shows what the agent reported, with its note and time', async () => {
    const { usecase } = makeUsecase({
      reports: {
        steps: {
          'signed-in': { at: '2026-12-20T09:00:00.000Z' },
          'events-found': { at: '2026-12-20T09:02:00.000Z', note: 'order-shipped' },
        },
        lastReportAt: '2026-12-20T09:02:00.000Z',
      },
    });

    const progress = await usecase.execute(command);

    expect(progress.steps[1]).to.deep.equal({
      id: 'events-found',
      status: 'completed',
      completedAt: '2026-12-20T09:02:00.000Z',
      note: 'order-shipped',
    });
    expect(progress.currentStep).to.equal(AgentSetupStepEnum.WORKFLOWS_CREATED);
    expect(progress.lastActivityAt).to.equal('2026-12-20T09:02:00.000Z');
  });

  it("reads the workflows, the Inbox connection and the first message from Novu's own data", async () => {
    const { usecase } = makeUsecase({
      workflows: [
        { name: 'Payment failed', identifier: 'payment-failed', createdAt: '2026-12-20T09:10:00.000Z' },
        { name: 'Demo', identifier: 'onboarding-demo-workflow', createdAt: '2026-12-20T09:08:00.000Z' },
        { name: 'Order shipped', identifier: 'order-shipped', createdAt: '2026-12-20T09:05:00.000Z' },
      ],
      firstConnection: { subscriberId: 'user-42', _subscriberId: 'sub-internal-1' },
      firstMessageAt: '2026-12-20T09:20:00.000Z',
    });

    const progress = await usecase.execute(command);

    expect(progress.workflows).to.deep.equal([
      { workflowId: 'payment-failed', name: 'Payment failed' },
      { workflowId: 'order-shipped', name: 'Order shipped' },
    ]);
    expect(progress.steps[2]).to.deep.equal({
      id: 'workflows-created',
      status: 'completed',
      completedAt: '2026-12-20T09:05:00.000Z',
    });
    expect(progress.steps[5]).to.deep.equal({
      id: 'first-notification',
      status: 'completed',
      completedAt: '2026-12-20T09:20:00.000Z',
    });
    expect(progress.currentStep).to.equal(undefined);
    expect(progress.lastActivityAt).to.equal('2026-12-20T09:10:00.000Z');
  });

  it('treats a step the agent did not report as done when a later step that needs it is done', async () => {
    const { usecase } = makeUsecase({
      workflows: [{ name: 'Order shipped', identifier: 'order-shipped', createdAt: '2026-12-20T09:05:00.000Z' }],
    });

    const progress = await usecase.execute(command);

    expect(statuses(progress)).to.deep.equal({
      'signed-in': 'completed',
      'events-found': 'completed',
      'workflows-created': 'completed',
      'inbox-added': 'pending',
      'inbox-loaded': 'pending',
      'first-notification': 'pending',
    });
    expect(progress.currentStep).to.equal(AgentSetupStepEnum.INBOX_ADDED);
  });

  it('does not count the demo workflow as a workflow the agent created', async () => {
    const { usecase } = makeUsecase({
      workflows: [{ name: 'Demo', identifier: 'onboarding-demo-workflow', createdAt: '2026-12-20T09:08:00.000Z' }],
    });

    const progress = await usecase.execute(command);

    expect(statuses(progress)['workflows-created']).to.equal('pending');
    expect(progress.workflows).to.deep.equal([]);
  });

  it('returns the subscriber and the origin of the app that loaded the Inbox', async () => {
    const { usecase, subscriberRepository } = makeUsecase({
      firstConnection: { subscriberId: 'user-42', _subscriberId: 'sub-internal-1', origin: 'http://localhost:3000' },
    });

    const progress = await usecase.execute(command);

    expect(progress.inbox).to.deep.equal({ subscriberId: 'user-42', origin: 'http://localhost:3000' });
    sinon.assert.notCalled(subscriberRepository.find);
  });

  it('checks the delivery for the record the subscriber id has now, when the subscriber was created again', async () => {
    const { usecase, messageRepository, subscriberRepository } = makeUsecase({
      firstConnection: { subscriberId: 'user-42', _subscriberId: 'sub-internal-1' },
      currentSubscriberInternalId: 'sub-internal-2',
      firstMessageAt: '2026-12-21T10:00:00.000Z',
    });

    const progress = await usecase.execute(command);

    expect(subscriberRepository.findOne.firstCall.args[0]).to.deep.equal({
      _environmentId: 'env-1',
      _organizationId: 'org-1',
      subscriberId: 'user-42',
    });
    expect(messageRepository.find.firstCall.args[0]._subscriberId).to.equal('sub-internal-2');
    expect(progress.inbox?.subscriberId).to.equal('user-42');
    expect(progress.firstNotification?.deliveredAt).to.equal('2026-12-21T10:00:00.000Z');
  });

  it('falls back to the newest subscriber for an Inbox that connected before the subscriber was saved', async () => {
    const { usecase, subscriberRepository } = makeUsecase({ inboxLoaded: true, newestSubscriberId: 'user-7' });

    const progress = await usecase.execute(command);

    expect(progress.inbox).to.deep.equal({ subscriberId: 'user-7' });
    expect(subscriberRepository.find.firstCall.args[0]).to.deep.equal({
      _environmentId: 'env-1',
      _organizationId: 'org-1',
    });
  });

  it('checks the delivery for the newest subscriber when the connection has none saved', async () => {
    const { usecase, messageRepository } = makeUsecase({
      inboxLoaded: true,
      newestSubscriberId: 'user-7',
      firstMessageAt: '2026-12-20T09:20:00.000Z',
    });

    const progress = await usecase.execute(command);

    expect(messageRepository.find.firstCall.args[0]._subscriberId).to.equal('newest-internal');
    sinon.assert.notCalled(messageRepository.buildContextExactMatchQuery);
    expect(progress.firstNotification?.deliveredAt).to.equal('2026-12-20T09:20:00.000Z');
  });

  it('counts nothing as delivered when Novu does not know a subscriber of the app', async () => {
    const { usecase, messageRepository } = makeUsecase({
      inboxLoaded: true,
      firstMessageAt: '2026-12-20T09:20:00.000Z',
    });

    const progress = await usecase.execute(command);

    sinon.assert.notCalled(messageRepository.find);
    expect(progress.inbox).to.deep.equal({});
    expect(progress.firstNotification).to.equal(undefined);
    expect(statuses(progress)['first-notification']).to.equal('pending');
  });

  it('has no Inbox and no first notification before the app loads the Inbox', async () => {
    const { usecase, messageRepository } = makeUsecase({ firstMessageAt: '2026-12-20T09:20:00.000Z' });

    const progress = await usecase.execute(command);

    sinon.assert.notCalled(messageRepository.find);
    expect(progress.inbox).to.equal(undefined);
    expect(progress.firstNotification).to.equal(undefined);
  });

  it("returns the context of the app's Inbox, and counts only a notification with that context", async () => {
    const { usecase, messageRepository } = makeUsecase({
      firstConnection: { subscriberId: 'user-42', _subscriberId: 'sub-internal-1', contextKeys: ['tenant:acme'] },
    });

    const progress = await usecase.execute(command);

    expect(progress.inbox).to.deep.equal({ subscriberId: 'user-42', context: { tenant: 'acme' } });
    expect(messageRepository.find.firstCall.args[0].exactMatchFor).to.deep.equal(['tenant:acme']);
    expect(messageRepository.find.firstCall.args[0]).to.not.have.property('contextKeys');
  });

  it("uses the Inbox's own match for an Inbox without context, so an older message without keys counts", async () => {
    const { usecase, messageRepository } = makeUsecase({
      firstConnection: { subscriberId: 'user-42', _subscriberId: 'sub-internal-1' },
    });

    await usecase.execute(command);

    expect(messageRepository.find.firstCall.args[0].exactMatchFor).to.deep.equal([]);
  });

  it("counts only a notification for the subscriber of the user's app, and returns what it says", async () => {
    const { usecase, messageRepository } = makeUsecase({
      firstConnection: { subscriberId: 'user-42', _subscriberId: 'sub-internal-1' },
      firstMessage: {
        createdAt: '2026-12-20T09:20:00.000Z',
        templateIdentifier: 'comment-mentioned',
        subject: 'Dana mentioned you',
        content: 'Can we ship this Friday?',
      },
    });

    const progress = await usecase.execute(command);

    expect(messageRepository.find.firstCall.args[0]._subscriberId).to.equal('sub-internal-1');
    expect(progress.firstNotification).to.deep.equal({
      workflowId: 'comment-mentioned',
      subject: 'Dana mentioned you',
      body: 'Can we ship this Friday?',
      deliveredAt: '2026-12-20T09:20:00.000Z',
    });
  });

  it('filters every read by the environment and the organization', async () => {
    const { usecase, reports, notificationTemplateRepository, integrationRepository, messageRepository } = makeUsecase({
      firstConnection: { subscriberId: 'user-42', _subscriberId: 'sub-internal-1' },
    });

    await usecase.execute(command);

    const scope = { _environmentId: 'env-1', _organizationId: 'org-1' };
    sinon.assert.calledOnceWithExactly(reports.get, { organizationId: 'org-1', environmentId: 'env-1' });
    expect(notificationTemplateRepository.find.firstCall.args[0]).to.deep.equal(scope);
    expect(integrationRepository.findOne.firstCall.args[0]).to.deep.equal({
      ...scope,
      channel: ChannelTypeEnum.IN_APP,
      connected: true,
    });
    expect(messageRepository.find.firstCall.args[0]).to.deep.equal({
      ...scope,
      _subscriberId: 'sub-internal-1',
      channel: ChannelTypeEnum.IN_APP,
      status: 'sent',
      exactMatchFor: [],
    });
  });
});

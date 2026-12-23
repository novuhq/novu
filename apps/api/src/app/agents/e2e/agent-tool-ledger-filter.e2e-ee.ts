import { WebSocketsQueueService } from '@novu/application-generic';
import {
  CommunityOrganizationRepository,
  ConversationActivitySenderTypeEnum,
  ConversationActivityTypeEnum,
  ConversationStatusEnum,
} from '@novu/dal';
import { ApiServiceLevelEnum } from '@novu/shared';
import { testServer, UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';
import { AgentConversationService } from '../conversation-runtime/conversation/agent-conversation.service';
import { activityRepository, conversationRepository } from './helpers/agent-test-setup';

const AGENT_ID = '000000000000000000000002';
const CHANNEL = { platform: 'slack', _integrationId: '000000000000000000000001', platformThreadId: 'thread-1' };

/**
 * Filter on an Enterprise organization's Production environment, with `otp` and `apiKey` among its words: resolving a
 * conversation sets them to [filtered] in its tool data and signal payloads, and leaves other conversations alone.
 */
describe('Agent tool ledger with Filter #novu-v2', () => {
  const organizationRepository = new CommunityOrganizationRepository();
  const savedEnv = {
    NOVU_ENTERPRISE: process.env.NOVU_ENTERPRISE,
    IS_SELF_HOSTED: process.env.IS_SELF_HOSTED,
    IS_DATA_PRIVACY_ENABLED: process.env.IS_DATA_PRIVACY_ENABLED,
    IS_RBAC_ENABLED: process.env.IS_RBAC_ENABLED,
  };
  let session: UserSession;

  beforeEach(async () => {
    process.env.NOVU_ENTERPRISE = 'true';
    delete process.env.IS_SELF_HOSTED;
    process.env.IS_DATA_PRIVACY_ENABLED = 'true';
    process.env.IS_RBAC_ENABLED = 'true';
    sinon.stub(testServer.getService(WebSocketsQueueService), 'add').resolves();

    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
    await session.switchToProdEnvironment();
    await organizationRepository.update(
      { _id: session.organization._id },
      { $set: { dataPrivacySettings: { filter: { enabled: true }, sensitiveFields: ['otp', 'apiKey'] } } }
    );
  });

  afterEach(() => {
    sinon.restore();
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  async function seedConversationWithToolData(): Promise<string> {
    const scope = { _environmentId: session.environment._id, _organizationId: session.organization._id };
    const conversation = await conversationRepository.create({
      identifier: `conv-filter-${Date.now()}-${Math.random()}`,
      _agentId: AGENT_ID,
      participants: [
        { type: 'agent' as const, id: AGENT_ID },
        { type: 'platform_user' as const, id: 'slack:U_SEED' },
      ],
      channels: [CHANNEL],
      status: ConversationStatusEnum.ACTIVE,
      title: 'Filter',
      metadata: {},
      ...scope,
      lastActivityAt: new Date().toISOString(),
    });
    const activity = {
      _conversationId: conversation._id,
      content: '',
      platform: CHANNEL.platform,
      _integrationId: CHANNEL._integrationId,
      platformThreadId: CHANNEL.platformThreadId,
      senderType: ConversationActivitySenderTypeEnum.AGENT,
      senderId: 'agent',
      ...scope,
    };

    await activityRepository.insertMany([
      {
        ...activity,
        identifier: `act-call-${conversation._id}`,
        type: ConversationActivityTypeEnum.TOOL_CALL,
        toolData: { toolCallId: 'toolu_1', toolName: 'send_code', input: { email: 'ada@acme.com', otp: '482913' } },
      },
      {
        ...activity,
        identifier: `act-result-${conversation._id}`,
        type: ConversationActivityTypeEnum.TOOL_RESULT,
        toolData: {
          toolCallId: 'toolu_1',
          output: { apiKey: 'sk_live_1', sent: true },
          content: [{ type: 'json', value: { apiKey: 'sk_live_1', sent: true } }],
        },
      },
      {
        ...activity,
        identifier: `act-signal-${conversation._id}`,
        type: ConversationActivityTypeEnum.SIGNAL,
        senderType: ConversationActivitySenderTypeEnum.SYSTEM,
        signalData: { type: 'tool-use', payload: { otp: '482913', step: 'verify' } },
      },
    ]);

    return conversation._id;
  }

  async function storedToolData(conversationId: string) {
    const activities = await activityRepository.findByConversation(session.environment._id, conversationId, 50);
    const byType = (type: ConversationActivityTypeEnum) => activities.find((activity) => activity.type === type);

    return {
      input: byType(ConversationActivityTypeEnum.TOOL_CALL)?.toolData?.input,
      output: byType(ConversationActivityTypeEnum.TOOL_RESULT)?.toolData?.output,
      content: byType(ConversationActivityTypeEnum.TOOL_RESULT)?.toolData?.content,
      signal: activities.find((activity) => activity.signalData?.type === 'tool-use')?.signalData?.payload,
    };
  }

  it("sets the resolved conversation's sensitive tool data to [filtered] and leaves an unresolved one alone", async () => {
    const resolved = await seedConversationWithToolData();
    const unresolved = await seedConversationWithToolData();

    await testServer.getService(AgentConversationService).resolveConversation({
      conversationId: resolved,
      channel: CHANNEL,
      agentIdentifier: 'agent',
      environmentId: session.environment._id,
      organizationId: session.organization._id,
    });

    expect(await storedToolData(resolved)).to.deep.equal({
      input: { email: 'ada@acme.com', otp: '[filtered]' },
      output: { apiKey: '[filtered]', sent: true },
      content: [{ type: 'json', value: { apiKey: '[filtered]', sent: true } }],
      signal: { otp: '[filtered]', step: 'verify' },
    });
    expect(await storedToolData(unresolved)).to.deep.equal({
      input: { email: 'ada@acme.com', otp: '482913' },
      output: { apiKey: 'sk_live_1', sent: true },
      content: [{ type: 'json', value: { apiKey: 'sk_live_1', sent: true } }],
      signal: { otp: '482913', step: 'verify' },
    });
  });

  it('leaves tool data alone in Development', async () => {
    await session.switchToDevEnvironment();
    const conversationId = await seedConversationWithToolData();

    await testServer.getService(AgentConversationService).resolveConversation({
      conversationId,
      channel: CHANNEL,
      agentIdentifier: 'agent',
      environmentId: session.environment._id,
      organizationId: session.organization._id,
    });

    expect((await storedToolData(conversationId)).input).to.deep.equal({ email: 'ada@acme.com', otp: '482913' });
  });
});

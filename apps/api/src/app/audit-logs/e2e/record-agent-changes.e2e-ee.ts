import { IntegrationRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum, ChannelTypeEnum, ChatProviderIdEnum } from '@novu/shared';
import { expect } from 'chai';
import {
  changesByField,
  expectMemberFromDashboard,
  expectNoAuditEvent,
  expectOneAuditEvent,
  useAuditedSession,
} from './audit-e2e.helpers';

describe('Audit log: agents #novu-v2', () => {
  const session = useAuditedSession();
  const integrationRepository = new IntegrationRepository();
  const savedFlag = process.env.IS_CONVERSATIONAL_AGENTS_ENABLED;

  before(() => {
    process.env.IS_CONVERSATIONAL_AGENTS_ENABLED = 'true';
  });

  after(() => {
    if (savedFlag === undefined) {
      delete process.env.IS_CONVERSATIONAL_AGENTS_ENABLED;
    } else {
      process.env.IS_CONVERSATIONAL_AGENTS_ENABLED = savedFlag;
    }
  });

  async function createAgent(identifier = 'audit-agent'): Promise<string> {
    const { body } = await session()
      .testAgent.post('/v1/agents')
      .send({ name: 'Audit agent', identifier, description: 'Answers questions' })
      .expect(201);

    return body.data._id;
  }

  /** A chat integration made straight in the database, so only linking it is recorded. */
  async function slackIntegration(identifier: string) {
    return integrationRepository.create({
      _environmentId: session().environment._id,
      _organizationId: session().organization._id,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      credentials: {},
      active: true,
      name: `Slack ${identifier}`,
      identifier,
      priority: 1,
      primary: false,
      deleted: false,
    });
  }

  it('records a created agent', async () => {
    const id = await createAgent();

    const event = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_CREATED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.AGENT,
      id,
      identifier: 'audit-agent',
      name: 'Audit agent',
    });
  });

  it('records an updated agent with what changed, apart from its bridge', async () => {
    await createAgent();

    await session().testAgent.patch('/v1/agents/audit-agent').send({ description: 'Answers billing questions' });

    const event = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_UPDATED);
    expectMemberFromDashboard(event, session());
    expect(event.changes).to.deep.equal([
      { field: 'description', before: 'Answers questions', after: 'Answers billing questions' },
    ]);
    await expectNoAuditEvent(session(), AuditActionEnum.AGENT_BRIDGE_UPDATED);
  });

  it('records a new bridge apart from the other settings', async () => {
    await createAgent();

    await session()
      .testAgent.put('/v1/agents/audit-agent/bridge')
      .send({ bridgeUrl: 'https://1.1.1.1/api/agent' })
      .expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_BRIDGE_UPDATED);
    expectMemberFromDashboard(event, session());
    expect(changesByField(event)).to.deep.include({
      bridgeUrl: { field: 'bridgeUrl', after: 'https://1.1.1.1/api/agent' },
    });
    await expectNoAuditEvent(session(), AuditActionEnum.AGENT_UPDATED);
  });

  it('records a deleted agent once, with nothing for its links', async () => {
    const id = await createAgent();
    await slackIntegration('slack-audit');
    await session()
      .testAgent.post('/v1/agents/audit-agent/integrations')
      .send({ integrationIdentifier: 'slack-audit' });

    await session().testAgent.delete('/v1/agents/audit-agent').expect(204);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_DELETED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ id, name: 'Audit agent' });
    await expectNoAuditEvent(session(), AuditActionEnum.AGENT_INTEGRATION_REMOVED);
  });

  describe('linked integrations', () => {
    it('records an integration linked to an agent', async () => {
      await createAgent();
      await slackIntegration('slack-audit');

      const { body } = await session()
        .testAgent.post('/v1/agents/audit-agent/integrations')
        .send({ integrationIdentifier: 'slack-audit' })
        .expect(201);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_INTEGRATION_ADDED);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({
        type: AuditResourceTypeEnum.AGENT_INTEGRATION,
        id: body.data._id,
        identifier: 'slack-audit',
        name: 'Slack slack-audit',
      });
      expect(event.details).to.deep.include({ agent: 'Audit agent' });
    });

    it('records a link pointed at another integration, naming both', async () => {
      await createAgent();
      await slackIntegration('slack-audit');
      await slackIntegration('slack-other');
      const { body } = await session()
        .testAgent.post('/v1/agents/audit-agent/integrations')
        .send({ integrationIdentifier: 'slack-audit' });

      await session()
        .testAgent.patch(`/v1/agents/audit-agent/integrations/${body.data._id}`)
        .send({ integrationIdentifier: 'slack-other' })
        .expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_INTEGRATION_UPDATED);
      expectMemberFromDashboard(event, session());
      expect(event.changes).to.deep.equal([{ field: 'integration', before: 'slack-audit', after: 'slack-other' }]);
    });

    it('records a removed link', async () => {
      await createAgent();
      await slackIntegration('slack-audit');
      const { body } = await session()
        .testAgent.post('/v1/agents/audit-agent/integrations')
        .send({ integrationIdentifier: 'slack-audit' });

      await session().testAgent.delete(`/v1/agents/audit-agent/integrations/${body.data._id}`).expect(204);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_INTEGRATION_REMOVED);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ id: body.data._id, identifier: 'slack-audit' });
    });
  });
});

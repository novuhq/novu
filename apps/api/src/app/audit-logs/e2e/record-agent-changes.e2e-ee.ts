import { IntegrationRepository } from '@novu/dal';
import {
  AgentRuntimeProviderIdEnum,
  AuditActionEnum,
  AuditResourceTypeEnum,
  ChannelTypeEnum,
  ChatProviderIdEnum,
  type IAuditEventsPage,
  IntegrationKindEnum,
  MCP_SERVERS,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { stubResolveAgentRuntime } from '../../agents/e2e/helpers/stub-resolve-agent-runtime';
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

  const AUDIT_AGENT = { type: AuditResourceTypeEnum.AGENT, identifier: 'audit-agent', name: 'Audit agent' };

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
    /** An integration as an agent's events name it in their details. */
    function integrationDetail(integration: { _id: string; identifier: string; name: string }) {
      return {
        integration: {
          id: integration._id,
          identifier: integration.identifier,
          name: integration.name,
          providerId: ChatProviderIdEnum.Slack,
        },
      };
    }

    it('records an integration linked to an agent as a change to the agent, naming the integration', async () => {
      const agentId = await createAgent();
      const slack = await slackIntegration('slack-audit');

      await session()
        .testAgent.post('/v1/agents/audit-agent/integrations')
        .send({ integrationIdentifier: 'slack-audit' })
        .expect(201);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_INTEGRATION_ADDED);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ ...AUDIT_AGENT, id: agentId });
      expect(event.details).to.deep.equal(integrationDetail(slack));
    });

    it('records a link pointed at another integration, naming both', async () => {
      const agentId = await createAgent();
      await slackIntegration('slack-audit');
      const other = await slackIntegration('slack-other');
      const { body } = await session()
        .testAgent.post('/v1/agents/audit-agent/integrations')
        .send({ integrationIdentifier: 'slack-audit' });

      await session()
        .testAgent.patch(`/v1/agents/audit-agent/integrations/${body.data._id}`)
        .send({ integrationIdentifier: 'slack-other' })
        .expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_INTEGRATION_UPDATED);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ ...AUDIT_AGENT, id: agentId });
      expect(event.details).to.deep.equal(integrationDetail(other));
      expect(event.changes).to.deep.equal([{ field: 'integration', before: 'slack-audit', after: 'slack-other' }]);
    });

    it('records a removed link as a change to the agent, naming the integration it pointed at', async () => {
      const agentId = await createAgent();
      const slack = await slackIntegration('slack-audit');
      const { body } = await session()
        .testAgent.post('/v1/agents/audit-agent/integrations')
        .send({ integrationIdentifier: 'slack-audit' });

      await session().testAgent.delete(`/v1/agents/audit-agent/integrations/${body.data._id}`).expect(204);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_INTEGRATION_REMOVED);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ ...AUDIT_AGENT, id: agentId });
      expect(event.details).to.deep.equal(integrationDetail(slack));
    });

    it("lists the agent's integration changes under agent.* and in the agent's history", async () => {
      const agentId = await createAgent();
      await slackIntegration('slack-audit');
      const { body } = await session()
        .testAgent.post('/v1/agents/audit-agent/integrations')
        .send({ integrationIdentifier: 'slack-audit' })
        .expect(201);
      await session().testAgent.delete(`/v1/agents/audit-agent/integrations/${body.data._id}`).expect(204);

      const actionsListed = async (query: string) => {
        const { body: page } = await session().testAgent.get(`/v2/audit-logs${query}`).expect(200);

        return (page as IAuditEventsPage).data.map((event) => event.action);
      };
      const agentChanges = [
        AuditActionEnum.AGENT_CREATED,
        AuditActionEnum.AGENT_INTEGRATION_ADDED,
        AuditActionEnum.AGENT_INTEGRATION_REMOVED,
      ];

      expect(await actionsListed('?actions=agent.*')).to.have.members(agentChanges);
      expect(await actionsListed(`?resourceId=${agentId}`)).to.have.members(agentChanges);
    });
  });

  describe('MCP servers', () => {
    const savedManagedFlag = process.env.IS_MANAGED_AGENT_RUNTIME_ENABLED;
    const LINEAR_NAME = MCP_SERVERS.find((entry) => entry.id === 'linear')?.name;

    before(() => {
      process.env.IS_MANAGED_AGENT_RUNTIME_ENABLED = 'true';
    });

    after(() => {
      if (savedManagedFlag === undefined) {
        delete process.env.IS_MANAGED_AGENT_RUNTIME_ENABLED;
      } else {
        process.env.IS_MANAGED_AGENT_RUNTIME_ENABLED = savedManagedFlag;
      }
    });

    afterEach(() => {
      sinon.restore();
    });

    /** A runtime provider that answers every call, so MCP servers can be switched on without Anthropic. */
    function fakeRuntimeProvider() {
      const config = { model: 'claude-3-5-sonnet-20241022', systemPrompt: '', mcpServers: [], tools: [] };

      return {
        providerId: AgentRuntimeProviderIdEnum.Anthropic,
        capabilities: {
          mcpServers: true,
          tools: true,
          model: true,
          systemPrompt: true,
          skills: true,
          tokenVault: true,
        },
        validateCredentials: sinon.stub().resolves(),
        createAgent: sinon.stub().resolves({ externalAgentId: 'ext-audit-agent' }),
        deleteAgent: sinon.stub().resolves(),
        getAgent: sinon.stub().resolves({ externalAgentId: 'ext-audit-agent', name: 'Audit agent' }),
        getEnvironment: sinon.stub().resolves({ id: 'env_audit_e2e', name: 'Default Env' }),
        getConfig: sinon.stub().resolves(config),
        refreshPlatformDefinition: sinon.stub().resolves(undefined),
        updateConfig: sinon.stub().resolves(config),
        provisionIntegration: sinon.stub().resolves({
          credentialsUpdate: { externalEnvironmentId: 'env_audit_e2e' },
          metadata: {},
        }),
        deprovisionIntegration: sinon.stub().resolves(),
        createVault: sinon.stub().resolves({ externalVaultId: 'vlt_audit_e2e' }),
        upsertVaultCredential: sinon.stub().resolves({ vaultCredentialId: 'vault-cred-audit' }),
        deleteVaultCredential: sinon.stub().resolves(),
      };
    }

    /** An agent whose brain runs on a managed runtime, the kind of agent MCP servers are switched on for. */
    async function createManagedAgent(): Promise<string> {
      stubResolveAgentRuntime(fakeRuntimeProvider());
      const runtime = await session()
        .testAgent.post('/v1/integrations')
        .send({
          providerId: AgentRuntimeProviderIdEnum.Anthropic,
          kind: IntegrationKindEnum.AGENT,
          credentials: { apiKey: 'sk-fake-anthropic-key-for-audit-e2e' },
          active: true,
          name: 'Audit runtime',
        })
        .expect(201);
      const integrationId: string = runtime.body._id ?? runtime.body.data?._id;
      const { body } = await session()
        .testAgent.post('/v1/agents')
        .send({
          name: 'Audit agent',
          identifier: 'audit-agent',
          runtime: 'managed',
          managedRuntime: { providerId: AgentRuntimeProviderIdEnum.Anthropic, integrationId },
        })
        .expect(201);

      return body.data._id;
    }

    it('records an MCP server added and removed as changes to the agent, naming the server', async () => {
      const agentId = await createManagedAgent();

      const { body } = await session()
        .testAgent.post('/v1/agents/audit-agent/mcp-servers')
        .send({ mcpId: 'linear' })
        .expect(201);
      await session().testAgent.delete('/v1/agents/audit-agent/mcp-servers/linear').expect(204);

      const added = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_MCP_SERVER_ADDED);
      const removed = await expectOneAuditEvent(session(), AuditActionEnum.AGENT_MCP_SERVER_REMOVED);

      for (const event of [added, removed]) {
        expectMemberFromDashboard(event, session());
        expect(event.resource).to.deep.include({ ...AUDIT_AGENT, id: agentId });
        expect(event.details).to.deep.equal({
          mcpServer: { id: body.data.id, identifier: 'linear', name: LINEAR_NAME },
        });
      }
    });
  });
});

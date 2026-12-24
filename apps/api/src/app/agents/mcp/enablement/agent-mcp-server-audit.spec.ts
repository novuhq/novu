import { AuditActionEnum, AuditResourceTypeEnum, MCP_SERVERS, McpConnectionScopeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { fakeAuditLogService } from '../../../audit-logs/e2e/audit-log.fake';
import { DisableAgentMcpServerCommand } from './disable-agent-mcp-server/disable-agent-mcp-server.command';
import { DisableAgentMcpServer } from './disable-agent-mcp-server/disable-agent-mcp-server.usecase';
import { EnableAgentMcpServerCommand } from './enable-agent-mcp-server/enable-agent-mcp-server.command';
import { EnableAgentMcpServer } from './enable-agent-mcp-server/enable-agent-mcp-server.usecase';

const scope = { environmentId: 'env-1', organizationId: 'org-1', userId: 'user-1' };
const LINEAR_NAME = MCP_SERVERS.find((entry) => entry.id === 'linear')?.name;
const AGENT = { _id: 'agent-1', identifier: 'audit-agent', name: 'Audit agent' };
const AGENT_RESOURCE = {
  type: AuditResourceTypeEnum.AGENT,
  id: 'agent-1',
  identifier: 'audit-agent',
  name: 'Audit agent',
};
const LINEAR = { mcpServer: { id: 'row-1', identifier: 'linear', name: LINEAR_NAME } };

describe('Agent MCP servers in the audit log', () => {
  afterEach(() => {
    sinon.restore();
  });

  function enableHarness(existing: Record<string, unknown> | null) {
    const rows = {
      findByAgentAndMcpId: sinon.stub().resolves(existing),
      create: sinon.stub().callsFake(async (doc: Record<string, unknown>) => ({ _id: 'row-1', ...doc })),
      findOneAndUpdate: sinon.stub().callsFake(async (_query: unknown, update: { $set: Record<string, unknown> }) => ({
        ...existing,
        ...update.$set,
      })),
    };
    const definitions = { reconcile: sinon.stub().resolves() };
    const agents = { findOne: sinon.stub().resolves(AGENT) };
    const { service: auditLogService, reports } = fakeAuditLogService();
    const usecase = new EnableAgentMcpServer(
      agents as never,
      rows as never,
      definitions as never,
      { track: sinon.stub(), mixpanelTrack: sinon.stub() } as never,
      { getFlag: sinon.stub().resolves(true) } as never,
      auditLogService as never
    );

    return { usecase, definitions, agents, reports };
  }

  function enable(defaultScope?: McpConnectionScopeEnum) {
    return EnableAgentMcpServerCommand.create({
      ...scope,
      agentIdentifier: 'audit-agent',
      mcpId: 'linear',
      ...(defaultScope ? { defaultScope } : {}),
    });
  }

  it('records an MCP server switched on as a change to the agent, naming the server as the catalog does', async () => {
    const { usecase, agents, reports } = enableHarness(null);

    await usecase.execute(enable());

    expect(reports).to.have.length(1);
    expect(reports[0]).to.deep.include({
      action: AuditActionEnum.AGENT_MCP_SERVER_ADDED,
      resource: AGENT_RESOURCE,
      details: LINEAR,
    });
    // The agent is named as it is, not by the identifier the request used.
    expect(agents.findOne.firstCall.args[1]).to.include.members(['identifier', 'name']);
  });

  it('keeps the identifier of an agent with no name, which the log then names it by', async () => {
    const { usecase, agents, reports } = enableHarness(null);
    agents.findOne.resolves({ _id: 'agent-1', identifier: 'audit-agent', name: '' });

    await usecase.execute(enable());

    expect(reports[0].resource).to.deep.include({
      type: AuditResourceTypeEnum.AGENT,
      id: 'agent-1',
      identifier: 'audit-agent',
    });
  });

  it('records it once even when syncing it to the runtime then fails', async () => {
    const { usecase, definitions, reports } = enableHarness(null);
    definitions.reconcile.rejects(new Error('provider down'));

    await usecase.execute(enable()).catch(() => undefined);

    expect(reports).to.have.length(1);
  });

  it('records a retry that changes how a failed server connects as an update, with what changed', async () => {
    const { usecase, reports } = enableHarness({
      _id: 'row-1',
      enabled: true,
      status: 'error',
      defaultScope: McpConnectionScopeEnum.Subscriber,
      defaultAuthMode: 'dcr',
    });

    await usecase.execute(enable(McpConnectionScopeEnum.Agent));

    expect(reports[0]).to.deep.include({
      action: AuditActionEnum.AGENT_MCP_SERVER_UPDATED,
      resource: AGENT_RESOURCE,
      details: LINEAR,
      before: { defaultScope: McpConnectionScopeEnum.Subscriber, defaultAuthMode: 'dcr' },
      after: { defaultScope: McpConnectionScopeEnum.Agent, defaultAuthMode: 'dcr' },
    });
  });

  function disableHarness(enabled: boolean) {
    const rows = {
      findByAgentAndMcpId: sinon.stub().resolves({ _id: 'row-1', enabled }),
      update: sinon.stub().resolves(),
      delete: sinon.stub().resolves(),
    };
    const definitions = { reconcile: sinon.stub().resolves() };
    const { service: auditLogService, reports } = fakeAuditLogService();
    const agents = { findOne: sinon.stub().resolves({ ...AGENT, runtime: 'self-hosted' }) };
    const usecase = new DisableAgentMcpServer(
      agents as never,
      rows as never,
      { delete: sinon.stub().resolves() } as never,
      {} as never,
      definitions as never,
      { track: sinon.stub(), mixpanelTrack: sinon.stub() } as never,
      { setContext: sinon.stub(), warn: sinon.stub(), error: sinon.stub() } as never,
      auditLogService as never
    );

    return { usecase, definitions, agents, reports };
  }

  const disable = DisableAgentMcpServerCommand.create({ ...scope, agentIdentifier: 'audit-agent', mcpId: 'linear' });

  it('records an MCP server switched off, even when syncing that to the runtime fails', async () => {
    const { usecase, definitions, agents, reports } = disableHarness(true);
    definitions.reconcile.rejects(new Error('provider down'));

    await usecase.execute(disable).catch(() => undefined);

    expect(reports).to.have.length(1);
    expect(reports[0]).to.deep.include({
      action: AuditActionEnum.AGENT_MCP_SERVER_REMOVED,
      resource: AGENT_RESOURCE,
      details: LINEAR,
    });
    expect(agents.findOne.firstCall.args[1]).to.include.members(['identifier', 'name']);
  });

  it('records nothing for a retry that finds the server already switched off', async () => {
    const { usecase, reports } = disableHarness(false);

    await usecase.execute(disable);

    expect(reports).to.have.length(0);
  });
});

import { AgentRuntimeProviderIdEnum, AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { fakeAuditLogService } from '../../../audit-logs/e2e/audit-log.fake';
import { stubResolveAgentRuntime } from '../../e2e/helpers/stub-resolve-agent-runtime';
import { UpdateAgentRuntimeConfigCommand } from './update-agent-runtime-config/update-agent-runtime-config.command';
import { UpdateAgentRuntimeConfig } from './update-agent-runtime-config/update-agent-runtime-config.usecase';

const agent = {
  _id: 'agent-1',
  identifier: 'audit-agent',
  name: 'Audit agent',
  runtime: 'managed',
  managedRuntime: {
    providerId: AgentRuntimeProviderIdEnum.Anthropic,
    _integrationId: 'int-1',
    externalAgentId: 'ext-1',
  },
};

const before = { model: 'claude-sonnet', systemPrompt: 'Be brief.', tools: [], mcpServers: [] };
const after = { model: 'claude-opus', systemPrompt: 'Be brief.', tools: [], mcpServers: [] };

describe('Agent runtime settings in the audit log', () => {
  afterEach(() => {
    sinon.restore();
  });

  function harness(isRecording: boolean) {
    const provider = { getConfig: sinon.stub().resolves(before), updateConfig: sinon.stub().resolves(after) };
    stubResolveAgentRuntime(provider);
    const { service: auditLogService, reports } = fakeAuditLogService({ isRecording });
    const usecase = new UpdateAgentRuntimeConfig(
      { findOne: sinon.stub().resolves(agent) } as never,
      { findOne: sinon.stub().resolves({ credentials: { apiKey: 'sk-ant-test' } }) } as never,
      { findByAgent: sinon.stub().resolves([]) } as never,
      { project: sinon.stub().returns([]) } as never,
      { setContext: sinon.stub() } as never,
      auditLogService as never
    );

    return { usecase, provider, reports };
  }

  const command = UpdateAgentRuntimeConfigCommand.create({
    environmentId: 'env-1',
    organizationId: 'org-1',
    userId: 'user-1',
    identifier: 'audit-agent',
    model: 'claude-opus',
  });

  it("records the runtime's settings before and after, asking the provider for the old ones", async () => {
    const { usecase, reports } = harness(true);

    await usecase.execute(command);

    expect(reports).to.have.length(1);
    const [report] = reports;
    expect(report).to.deep.include({
      action: AuditActionEnum.AGENT_RUNTIME_UPDATED,
      resource: { type: AuditResourceTypeEnum.AGENT, id: 'agent-1', identifier: 'audit-agent', name: 'Audit agent' },
    });
    expect(report.before).to.deep.include({ model: 'claude-sonnet' });
    expect(report.after).to.deep.include({ model: 'claude-opus' });
  });

  it("doesn't ask the provider for the old settings when the organization's changes aren't recorded", async () => {
    const { usecase, provider } = harness(false);

    await usecase.execute(command);

    expect(provider.getConfig.called).to.equal(false);
  });
});

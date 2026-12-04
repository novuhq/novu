import type { AgentEntity } from '@novu/dal';
import { AgentRuntimeConfigDto, AuditResourceTypeEnum, IAuditEventResource, MCP_SERVERS } from '@novu/shared';

/** An agent in the audit log, named as the dashboard names it. */
export function agentResource(agent: Pick<AgentEntity, '_id' | 'identifier' | 'name'>): IAuditEventResource {
  return { type: AuditResourceTypeEnum.AGENT, id: agent._id, identifier: agent.identifier, name: agent.name };
}

/** The settings of an agent a person changes on its page, apart from its bridge and runtime. */
export function agentSettingsView(agent: AgentEntity) {
  return {
    name: agent.name,
    description: agent.description,
    active: agent.active,
    behavior: agent.behavior,
  };
}

/** Where an agent's brain runs when it is self-hosted: its bridge, and the dev tunnel the CLI points it at. */
export function agentBridgeView(agent: AgentEntity) {
  return {
    bridgeUrl: agent.bridgeUrl,
    devBridgeUrl: agent.devBridgeUrl,
    devBridgeActive: agent.devBridgeActive,
  };
}

/** What a managed runtime runs with, as its provider reports it: the model, prompt, tools and skills. */
export function agentRuntimeConfigView(config: AgentRuntimeConfigDto) {
  return {
    model: config.model,
    systemPrompt: config.systemPrompt,
    tools: config.tools,
    skills: config.skills,
  };
}

/** An MCP server switched on for an agent, named as the catalog names it. */
export function agentMcpServerResource(row: { _id: string }, mcpId: string): IAuditEventResource {
  return {
    type: AuditResourceTypeEnum.AGENT_MCP_SERVER,
    id: row._id,
    identifier: mcpId,
    name: MCP_SERVERS.find((entry) => entry.id === mcpId)?.name ?? mcpId,
  };
}

/** An integration linked to an agent, named by the integration, as the agent's page lists it. */
export function agentIntegrationResource(
  link: { _id: string },
  integration: { identifier: string; name?: string }
): IAuditEventResource {
  return {
    type: AuditResourceTypeEnum.AGENT_INTEGRATION,
    id: link._id,
    identifier: integration.identifier,
    name: integration.name ?? integration.identifier,
  };
}

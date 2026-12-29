import type { AgentEntity } from '@novu/dal';
import { AgentRuntimeConfigDto, AuditResourceTypeEnum, IAuditEventResource, MCP_SERVERS } from '@novu/shared';

/**
 * An agent in the audit log, named as the dashboard names it. Its MCP servers and integrations are parts of it, so
 * their changes are about the agent too, and its history holds them.
 */
export function agentResource(
  agent: Pick<AgentEntity, '_id'> & Partial<Pick<AgentEntity, 'identifier' | 'name'>>
): IAuditEventResource {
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

/**
 * The details an agent's event names one of its MCP servers by: the agent's row for it, the catalog id as its
 * identifier, and its name as the catalog names it.
 */
export function agentMcpServerDetails(row: { _id: string }, mcpId: string) {
  return {
    mcpServer: {
      id: row._id,
      identifier: mcpId,
      name: MCP_SERVERS.find((entry) => entry.id === mcpId)?.name ?? mcpId,
    },
  };
}

/**
 * The details an agent's event names one of its integrations by, as the agent's page lists it: the integration's id,
 * identifier, name and provider. Only its id is known once the integration itself is gone.
 */
export function agentIntegrationDetails(integration: {
  _id: string;
  identifier?: string;
  name?: string;
  providerId?: string;
}) {
  const { _id, identifier, name, providerId } = integration;

  return {
    integration: {
      id: _id,
      ...(identifier ? { identifier } : {}),
      ...(name || identifier ? { name: name || identifier } : {}),
      ...(providerId ? { providerId } : {}),
    },
  };
}

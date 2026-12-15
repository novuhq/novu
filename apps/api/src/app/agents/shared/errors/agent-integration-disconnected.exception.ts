import { UnprocessableEntityException } from '@nestjs/common';
import type { AgentExceptionTenant } from './agent-inactive.exception';

/**
 * Raised when a webhook or outbound flow targets an integration whose link to
 * the agent was deliberately disconnected (tombstoned). The inbound controller
 * maps this to a 200 response so chat platforms stop retrying delivery.
 */
export class AgentIntegrationDisconnectedException extends UnprocessableEntityException {
  constructor(
    agentId: string,
    integrationIdentifier: string,
    readonly tenant?: AgentExceptionTenant
  ) {
    super(`Integration ${integrationIdentifier} is disconnected from agent ${agentId}`);
  }
}

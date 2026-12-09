import { UnprocessableEntityException } from '@nestjs/common';

/** Where the inactive agent lives, so the webhook's request log can be written for its organization. */
export interface AgentExceptionTenant {
  organizationId: string;
  environmentId: string;
  platform?: string;
}

export class AgentInactiveException extends UnprocessableEntityException {
  constructor(
    agentId: string,
    readonly tenant?: AgentExceptionTenant
  ) {
    super(`Agent ${agentId} is inactive`);
  }
}

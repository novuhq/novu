import { UnprocessableEntityException } from '@nestjs/common';
import type { AgentExceptionTenant } from './agent-inactive.exception';

/** A known agent whose platform setup is unfinished (e.g. no Slack signing secret or bot token). */
export class AgentSetupIncompleteException extends UnprocessableEntityException {
  constructor(
    message: string,
    readonly tenant?: AgentExceptionTenant
  ) {
    super(message);
  }
}

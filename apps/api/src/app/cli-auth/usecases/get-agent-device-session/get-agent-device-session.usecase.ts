import { Injectable, NotFoundException } from '@nestjs/common';
import { CLI_DEVICE_SESSION_NAME_AGENT_SETUP, type CliAgentDeviceSessionResponse } from '@novu/shared';

import { CliDeviceSessionService } from '../../services/cli-device-session.service';
import { isAgentAuthEnabled } from '../../utils/agent-token';
import { AGENT_SESSION_NOT_FOUND_MESSAGE } from '../approve-agent-device-session/approve-agent-device-session.usecase';

/**
 * What the dashboard shows before an agent's sign-in is approved: whether one is still waiting for the code
 * in the link, and the computer it was started on. Reading it changes nothing.
 */
@Injectable()
export class GetAgentDeviceSession {
  constructor(private readonly cliDeviceSessionService: CliDeviceSessionService) {}

  async execute(userCode: string): Promise<CliAgentDeviceSessionResponse> {
    const pending = isAgentAuthEnabled() ? await this.cliDeviceSessionService.getPendingByUserCode(userCode) : null;
    if (pending?.name !== CLI_DEVICE_SESSION_NAME_AGENT_SETUP) {
      throw new NotFoundException(AGENT_SESSION_NOT_FOUND_MESSAGE);
    }

    return pending.machineName ? { machineName: pending.machineName } : {};
  }
}

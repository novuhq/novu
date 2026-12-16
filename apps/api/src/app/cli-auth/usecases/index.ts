import { ApproveAgentDeviceSession } from './approve-agent-device-session/approve-agent-device-session.usecase';
import { ApproveCliDeviceSession } from './approve-cli-device-session/approve-cli-device-session.usecase';
import { GetAgentDeviceSession } from './get-agent-device-session/get-agent-device-session.usecase';

export const USE_CASES = [ApproveCliDeviceSession, ApproveAgentDeviceSession, GetAgentDeviceSession];

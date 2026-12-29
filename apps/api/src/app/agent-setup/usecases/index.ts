import { GetAgentSetupProgress } from './get-agent-setup-progress/get-agent-setup-progress.usecase';
import { GetNextStepSignals } from './get-next-step-signals/get-next-step-signals.usecase';
import { ReportAgentSetupStep } from './report-agent-setup-step/report-agent-setup-step.usecase';

export const USE_CASES = [GetAgentSetupProgress, GetNextStepSignals, ReportAgentSetupStep];

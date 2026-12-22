import type { AgentSetupProgress, IEnvironment } from '@novu/shared';
import { get } from './api.client';

/** The progress of the agent setup of one environment: what the agent reported and what Novu reads from its own data. */
export async function getAgentSetupProgress({
  environment,
}: {
  environment: IEnvironment;
}): Promise<AgentSetupProgress> {
  const { data } = await get<{ data: AgentSetupProgress }>('/agent-setup/progress', { environment });

  return data;
}

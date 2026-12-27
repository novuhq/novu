import type { AgentSetupPath, AgentSetupProgress, IEnvironment } from '@novu/shared';
import { get, post } from './api.client';

/** The progress of the agent setup of one environment: what the agent reported and what Novu reads from its own data. */
export async function getAgentSetupProgress({
  environment,
}: {
  environment: IEnvironment;
}): Promise<AgentSetupProgress> {
  const { data } = await get<{ data: AgentSetupProgress }>('/agent-setup/progress', { environment });

  return data;
}

/** What Novu knows about the steps after the first notification that its other data does not show. */
export type NextStepSignals = {
  /** The API accepted a trigger made with the secret key of the environment. */
  triggeredWithSecretKey: boolean;
};

export async function getNextStepSignals({ environment }: { environment: IEnvironment }): Promise<NextStepSignals> {
  const { data } = await get<{ data: NextStepSignals }>('/agent-setup/progress/next-steps', { environment });

  return data;
}

/** How the user started the setup, and in which coding agent when the dashboard opened the prompt in one. */
export async function saveAgentSetupPath({
  environment,
  path,
  codingAgent,
}: {
  environment: IEnvironment;
  path: AgentSetupPath;
  codingAgent?: string;
}): Promise<void> {
  await post('/agent-setup/progress/path', { environment, body: { path, ...(codingAgent ? { codingAgent } : {}) } });
}

import { type AgentSetupPath, EnvironmentTypeEnum } from '@novu/shared';
import { useCallback } from 'react';
import { saveAgentSetupPath } from '@/api/agent-setup';
import { useEnvironment } from '@/context/environment/hooks';

/** How a user took the setup prompt: the dashboard opened it in a coding agent, or the user copied it. */
export type SetupPromptUse = { path: Exclude<AgentSetupPath, 'manual'>; codingAgent?: string };

/**
 * Tells the API how the user started the setup, so the activation funnel events carry the path. The setup is on
 * Development, so that environment sends it. It is analytics only: a failure changes nothing for the user, and the
 * promise it returns never rejects. It is `undefined` while there is no environment to send it for.
 */
export function useSaveAgentSetupPath() {
  const { currentEnvironment, environments } = useEnvironment();
  const environment =
    environments?.find((candidate) => candidate.type === EnvironmentTypeEnum.DEV) ?? currentEnvironment;

  return useCallback(
    (path: AgentSetupPath, codingAgent?: string) => {
      if (!environment) return undefined;

      return saveAgentSetupPath({ environment, path, codingAgent }).then(
        () => undefined,
        () => undefined
      );
    },
    [environment]
  );
}

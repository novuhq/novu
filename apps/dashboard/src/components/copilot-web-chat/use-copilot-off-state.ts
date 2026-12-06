import { IS_SELF_HOSTED } from '@/config';
import { useCopilotSettings } from '@/hooks/use-copilot-settings';
import { type CopilotOffState, getCopilotOffState } from './copilot-opt-in';

/** What the organization's Copilot switch does to the Copilot of the workflow editor or of a dashboard page. */
export function useCopilotOffState({ isWorkflowEditor }: { isWorkflowEditor: boolean }): CopilotOffState {
  const { data, isLoading, isError } = useCopilotSettings();

  return getCopilotOffState({ isCloudOnly: IS_SELF_HOSTED, isWorkflowEditor, settings: { data, isLoading, isError } });
}

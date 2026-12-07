import { EnvironmentTypeEnum, FeatureFlagsKeysEnum } from '@novu/shared';
import { createContext, useContext } from 'react';
import { IS_AI_FEATURES_ENABLED } from '@/config';
import { useEnvironment } from '@/context/environment/hooks';
import { useFeatureFlag, useLaunchDarklyIdentified } from '@/hooks/use-feature-flag';
import { type CopilotMode, type EditorCopilotMode, isWebChatMode } from './copilot-mode';
import { useRegisterCopilotContext } from './copilot-web-chat-context';
import type { CopilotPageContext } from './copilot-web-chat-utils';

/** `null` is no Copilot, which is also what a page outside `CopilotModeProvider` (the local editor) gets. */
export const CopilotModeContext = createContext<EditorCopilotMode | null>(null);

/** Whether this visit shows the legacy Copilot only until its unreviewed changes are kept or discarded. */
export const LegacyCopilotMigrationContext = createContext(false);

export function useIsLegacyCopilotMigrationPending(): boolean {
  return useContext(LegacyCopilotMigrationContext);
}

/** The Copilot mode the flags ask for right now; LaunchDarkly can change it mid-visit. */
export function useLiveCopilotMode(): CopilotMode {
  const isWebChatEnabled =
    useFeatureFlag(FeatureFlagsKeysEnum.IS_COPILOT_WEB_CHAT_ENABLED, false) && IS_AI_FEATURES_ENABLED;
  const isPopoverEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_COPILOT_WEB_CHAT_POPOVER_ENABLED, false);

  if (!isWebChatEnabled) {
    return 'legacy';
  }

  return isPopoverEnabled ? 'web-chat-popover' : 'web-chat-sidebar';
}

/**
 * Whether the flags give the organization the web-chat Copilot, `isLoading` until LaunchDarkly has identified it. The
 * Copilot switches in Organization settings ship with it: they show and apply only while it is on.
 */
export function useCopilotWebChatFlag(): { isOn: boolean; isLoading: boolean } {
  const liveMode = useLiveCopilotMode();
  const isLaunchDarklyIdentified = useLaunchDarklyIdentified();

  return { isOn: isLaunchDarklyIdentified && isWebChatMode(liveMode), isLoading: !isLaunchDarklyIdentified };
}

/**
 * Called by the canvas and the step editor: what this visit shows for the Copilot (a `pending-*` prediction while its
 * mode resolves, `null` for none). Registers the page with web chat when web chat is the Copilot.
 */
export function useWorkflowEditorCopilot(
  context: CopilotPageContext & { onRefetch: () => void }
): EditorCopilotMode | null {
  const mode = useContext(CopilotModeContext);

  useRegisterCopilotContext({ ...context, enabled: isWebChatMode(mode) });

  return mode;
}

/**
 * Whether the create-workflow modal hands guided generation to web chat. It reads the live flags while the editor
 * fixes its mode per visit, and the two agree on the workflow it creates: the create route is only reachable with AI
 * workflow generation on (pages/create-workflow.tsx), and a new workflow has no legacy chat to review.
 */
export function useCopilotWebChatActive(): boolean {
  const { currentEnvironment } = useEnvironment();
  const liveMode = useLiveCopilotMode();

  return isWebChatMode(liveMode) && currentEnvironment?.type === EnvironmentTypeEnum.DEV;
}

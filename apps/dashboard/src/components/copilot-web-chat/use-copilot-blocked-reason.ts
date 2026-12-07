import { IS_SELF_HOSTED } from '@/config';
import { useCopilotSettings } from '@/hooks/use-copilot-settings';
import { useCopilotWebChatFlag } from './copilot-mode-context';
import type { CopilotBlockedReason } from './copilot-web-chat-context';

/** Why the Copilot can't run in this organization, or `undefined` when it can; `isLoading` until that is known. */
export function useCopilotBlockedReason(): { blockedReason?: CopilotBlockedReason; isLoading: boolean } {
  const { settings, isLoading } = useCopilotSettings();
  const webChatFlag = useCopilotWebChatFlag();

  if (IS_SELF_HOSTED) {
    return { blockedReason: 'cloud-only', isLoading: false };
  }

  if (webChatFlag.isLoading) {
    return { isLoading: true };
  }

  // The switch ships with the web-chat Copilot, so it leaves the legacy one alone.
  if (!webChatFlag.isOn) {
    return { isLoading: false };
  }

  if (isLoading) {
    return { isLoading: true };
  }

  return { blockedReason: settings.dashboardEnabled ? undefined : 'turned-off', isLoading: false };
}

import { useCallback } from 'react';
import { toDashboardPath } from './copilot-web-chat-utils';
import { useCopilotLinkNavigate } from './use-copilot-link-navigate';

/**
 * Opens a dashboard link from a Copilot answer in the app, and has the Copilot on that page continue this chat. Returns
 * false, opening nothing, for any other link.
 */
export function useOpenCopilotLink(): (url: string) => boolean {
  const navigateInPlace = useCopilotLinkNavigate();

  return useCallback(
    (url: string) => {
      if (!toDashboardPath(url, window.location.origin)) return false;

      navigateInPlace(url);

      return true;
    },
    [navigateInPlace]
  );
}

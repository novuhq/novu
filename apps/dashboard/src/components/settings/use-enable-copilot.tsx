import { PermissionsEnum } from '@novu/shared';
import { type ReactNode, useCallback, useState } from 'react';
import { useAuth } from '@/context/auth/hooks';
import { useUpdateCopilotSettings } from '@/hooks/use-copilot-settings';
import { useHasPermission } from '@/hooks/use-has-permission';
import { CopilotConsentDialog } from './copilot-consent-dialog';
import { showCopilotSwitchToast } from './copilot-settings-toasts';
import { getCopilotOrganizationName } from './copilot-settings-utils';

export type RequestEnableCopilotOptions = {
  /** Runs once Copilot is on for the organization, after the save succeeded. Not on cancel or a failed save. */
  onEnabled?: () => void;
};

export type EnableCopilot = {
  /** Whether this member may turn Copilot on (owners and admins). Others ask one of them instead. */
  canEnable: boolean;
  /** Opens the consent dialog. Does nothing for members who can't turn Copilot on. */
  requestEnable: (options?: RequestEnableCopilotOptions) => void;
  /** Render it once, anywhere: it portals itself. */
  consentDialog: ReactNode;
  isEnabling: boolean;
};

/**
 * Turns Copilot on for the whole organization (dashboard and Slack) after an admin approves the consent dialog, then
 * confirms it with a toast. A failed save shows an error toast and keeps the dialog open.
 */
export function useEnableCopilot(): EnableCopilot {
  const { currentOrganization } = useAuth();
  const has = useHasPermission();
  const updateCopilotSettings = useUpdateCopilotSettings();
  const [request, setRequest] = useState<RequestEnableCopilotOptions | null>(null);
  const canEnable = has({ permission: PermissionsEnum.ORG_SETTINGS_WRITE });
  const organizationName = getCopilotOrganizationName(currentOrganization?.name);

  const requestEnable = useCallback(
    (options: RequestEnableCopilotOptions = {}) => {
      if (canEnable) {
        setRequest(options);
      }
    },
    [canEnable]
  );

  const approve = async () => {
    if (!request) {
      return;
    }

    try {
      await updateCopilotSettings.mutateAsync({ dashboardEnabled: true, slackEnabled: true });
    } catch {
      // The save's own error toast explains it and the switch goes back to off.
      return;
    }

    setRequest(null);
    showCopilotSwitchToast('enabled', organizationName);
    request.onEnabled?.();
  };

  const consentDialog = (
    <CopilotConsentDialog
      open={request !== null}
      organizationName={organizationName}
      isSaving={updateCopilotSettings.isPending}
      onApprove={() => void approve()}
      onCancel={() => setRequest(null)}
    />
  );

  return { canEnable, requestEnable, consentDialog, isEnabling: updateCopilotSettings.isPending };
}

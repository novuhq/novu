import { PermissionsEnum } from '@novu/shared';
import { type ReactNode, useState } from 'react';
import { useAuth } from '@/context/auth/hooks';
import { useUpdateCopilotSettings } from '@/hooks/use-copilot-settings';
import { useHasPermission } from '@/hooks/use-has-permission';
import { CopilotConsentDialog } from './copilot-consent-dialog';
import { showCopilotEnabledToast, showCopilotTurnedOffToast } from './copilot-settings-toasts';
import { getCopilotOrganizationName } from './copilot-settings-utils';

export type RequestEnableCopilotOptions = {
  /**
   * Runs once Copilot is on for the organization: after the save and the read that follows it, so the settings
   * already show it on. Runs even if the caller unmounted meanwhile. Not on cancel or a failed save.
   */
  onEnabled?: () => void;
};

export type CopilotOptIn = {
  /** Whether this member may turn Copilot on or off (owners and admins). Others ask one of them instead. */
  canChange: boolean;
  /** Opens the consent dialog. Does nothing for members who can't change Copilot. */
  requestEnable: (options?: RequestEnableCopilotOptions) => void;
  /** Turns Copilot off for the organization right away. Does nothing for members who can't change Copilot. */
  turnOff: () => void;
  /** Render it once, anywhere: it portals itself. */
  consentDialog: ReactNode;
};

/**
 * Turns Copilot on for the whole organization (dashboard and Slack) once an admin approves the consent dialog, and off
 * without one. Each confirms with a toast. A failed save shows an error toast and keeps the dialog open.
 */
export function useCopilotOptIn(): CopilotOptIn {
  const { currentOrganization } = useAuth();
  const has = useHasPermission();
  const updateCopilotSettings = useUpdateCopilotSettings();
  const [request, setRequest] = useState<RequestEnableCopilotOptions | null>(null);
  const canChange = has({ permission: PermissionsEnum.ORG_SETTINGS_WRITE });
  const organizationName = getCopilotOrganizationName(currentOrganization?.name);

  // `mutateAsync`, not `mutate` callbacks: the chat card that asks unmounts once Copilot is on, and its held question
  // must still be sent. A failed save already showed its error toast, so its rejection is ignored here.
  const save = (dashboardEnabled: boolean, onSaved: () => void) => {
    updateCopilotSettings.mutateAsync({ dashboardEnabled, slackEnabled: dashboardEnabled }).then(onSaved, () => {});
  };

  const requestEnable = (options: RequestEnableCopilotOptions = {}) => {
    if (canChange) {
      setRequest(options);
    }
  };

  const approve = () => {
    if (!request) {
      return;
    }

    save(true, () => {
      setRequest(null);
      showCopilotEnabledToast(organizationName);
      request.onEnabled?.();
    });
  };

  const turnOff = () => {
    if (canChange) {
      save(false, () => showCopilotTurnedOffToast(organizationName));
    }
  };

  const consentDialog = (
    <CopilotConsentDialog
      open={request !== null}
      organizationName={organizationName}
      isSaving={updateCopilotSettings.isPending}
      onApprove={approve}
      onCancel={() => setRequest(null)}
    />
  );

  return { canChange, requestEnable, turnOff, consentDialog };
}

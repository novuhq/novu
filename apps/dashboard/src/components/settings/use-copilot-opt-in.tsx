import { PermissionsEnum } from '@novu/shared';
import { type ReactNode, useState } from 'react';
import { useAuth } from '@/context/auth/hooks';
import { useCopilotSettings, useUpdateCopilotSettings } from '@/hooks/use-copilot-settings';
import { useHasPermission } from '@/hooks/use-has-permission';
import { CopilotConsentDialog } from './copilot-consent-dialog';
import { showCopilotEnabledToast, showCopilotTurnedOffToast } from './copilot-settings-toasts';
import { type CopilotSwitch, getCopilotOrganizationName, getCopilotSwitchChange } from './copilot-settings-utils';

export type RequestEnableCopilotOptions = {
  /** Where to turn Copilot on; the dashboard unless set. */
  copilotSwitch?: CopilotSwitch;
  /**
   * Runs when the admin approves, as the save starts. Not on cancel. A chat waiting to send a held question can't
   * connect before the save lands and the settings say Copilot is on, so the question can be released right away.
   */
  onApprove?: () => void;
  /** Runs when that save fails, after its error toast: Copilot stays off and the dialog stays open. */
  onFailed?: () => void;
};

export type CopilotOptIn = {
  /** Whether this member may turn Copilot on or off (owners and admins). Others ask one of them instead. */
  canChange: boolean;
  /**
   * Turns Copilot on in the dashboard or in Slack: through the consent dialog while it is off in both, right away once
   * an admin consented for the other. Does nothing for members who can't change Copilot.
   */
  requestEnable: (options?: RequestEnableCopilotOptions) => void;
  /** Turns Copilot off in the dashboard (or Slack) right away. Does nothing for members who can't change Copilot. */
  turnOff: (copilotSwitch?: CopilotSwitch) => void;
  /** Render it once, anywhere: it portals itself. */
  consentDialog: ReactNode;
};

/**
 * Turns Copilot on in the dashboard or in Slack, each on its own, and off without a dialog. The first one turned on
 * asks an admin to approve the consent dialog, which covers both. Each confirms with a toast. A failed save shows an
 * error toast and keeps the dialog open.
 */
export function useCopilotOptIn(): CopilotOptIn {
  const { currentOrganization } = useAuth();
  const has = useHasPermission();
  const { settings } = useCopilotSettings();
  const updateCopilotSettings = useUpdateCopilotSettings();
  const [request, setRequest] = useState<RequestEnableCopilotOptions | null>(null);
  const canChange = has({ permission: PermissionsEnum.ORG_SETTINGS_WRITE });
  const organizationName = getCopilotOrganizationName(currentOrganization?.name);
  const hasConsent = settings.dashboardEnabled || settings.slackEnabled;

  // `mutateAsync`, not `mutate` callbacks, which are dropped once the caller unmounts: a failed save must still put a
  // held question back under its card. The failure already showed its error toast.
  const save = (copilotSwitch: CopilotSwitch, isEnabled: boolean, onSaved: () => void, onFailed?: () => void) => {
    updateCopilotSettings
      .mutateAsync(getCopilotSwitchChange(copilotSwitch, isEnabled))
      .then(onSaved, () => onFailed?.());
  };

  const enable = ({ copilotSwitch = 'dashboard', onApprove, onFailed }: RequestEnableCopilotOptions) => {
    onApprove?.();
    save(
      copilotSwitch,
      true,
      () => {
        setRequest(null);
        showCopilotEnabledToast(organizationName, copilotSwitch);
      },
      onFailed
    );
  };

  const requestEnable = (options: RequestEnableCopilotOptions = {}) => {
    if (!canChange) {
      return;
    }

    if (hasConsent) {
      enable(options);
    } else {
      setRequest(options);
    }
  };

  const approve = () => {
    if (request) {
      enable(request);
    }
  };

  const turnOff = (copilotSwitch: CopilotSwitch = 'dashboard') => {
    if (canChange) {
      save(copilotSwitch, false, () => showCopilotTurnedOffToast(organizationName, copilotSwitch));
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

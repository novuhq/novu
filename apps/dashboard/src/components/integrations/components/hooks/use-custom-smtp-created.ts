import { EmailProviderIdEnum, type IIntegration, IntegrationConnectionStatusEnum } from '@novu/shared';
import { showSuccessToast, showWarningToast } from '@/components/primitives/sonner-helpers';
import { useVerifyIntegration } from './use-integration-verification';

const UNCONFIRMED_MESSAGE = 'The integration is saved. Open it and run Verify integration to check again.';

/**
 * What the connect sheet says and does once an integration is created. For Custom SMTP set up in the store it logs
 * in to the server Novu was just given, without sending an email, and says so when it can't: a wrong port or
 * password is otherwise found on the first send. The sheet is closed by then; the integration's card shows the
 * result too.
 */
export function useCustomSmtpCreated(providerId: string | undefined, usesSetupLayout: boolean) {
  const verifyIntegration = useVerifyIntegration();
  const isCustomSmtpSetup = usesSetupLayout && providerId === EmailProviderIdEnum.CustomSMTP;

  const reportLogin = async (integration: IIntegration) => {
    if (!isCustomSmtpSetup) return;

    try {
      const result = await verifyIntegration(integration);

      if (result.status === IntegrationConnectionStatusEnum.VALID) {
        showSuccessToast('Novu logged in to your SMTP server.');
      } else if (
        result.status === IntegrationConnectionStatusEnum.INVALID ||
        result.status === IntegrationConnectionStatusEnum.UNREACHABLE
      ) {
        showWarningToast(
          `${result.message} Open the integration to check the host, port, encryption and password.`,
          'Novu couldn’t log in to your SMTP server'
        );
      } else if (result.status === IntegrationConnectionStatusEnum.INCONCLUSIVE) {
        showWarningToast(UNCONFIRMED_MESSAGE, 'Novu couldn’t confirm the SMTP login');
      }
    } catch {
      // The check itself failed to run; the integration is saved either way.
      showWarningToast(UNCONFIRMED_MESSAGE, 'Novu couldn’t check the SMTP login');
    }
  };

  return {
    createdMessage: isCustomSmtpSetup
      ? 'Custom SMTP connected. Checking that Novu can log in…'
      : 'Integration created successfully',
    reportLogin,
  };
}

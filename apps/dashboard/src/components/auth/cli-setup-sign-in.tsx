import { useOrganization } from '@clerk/react';
import { CLI_DEVICE_SESSION_NAME_NOVU_SETUP, PermissionsEnum } from '@novu/shared';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RiErrorWarningLine, RiLoader4Line, RiLockLine, RiPlayFill } from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { NovuApiError } from '@/api/api.client';
import { approveCliDeviceSession } from '@/api/cli-auth';
import { Button } from '@/components/primitives/button';
import { useEnvironment } from '@/context/environment/hooks';
import { useFetchApiKeys } from '@/hooks/use-fetch-api-keys';
import { useHasPermission } from '@/hooks/use-has-permission';
import { useTelemetry } from '@/hooks/use-telemetry';
import { clearPendingCliAuth, describeCliSetupProject, isCliAuthNewOrganization } from '@/utils/cli-auth-pending';
import { ROUTES } from '@/utils/routes';
import { TelemetryEvent } from '@/utils/telemetry';
import { DARK_BUTTON_CLASS } from './organization-picker';

const TITLE = 'Connect your coding agent';

type CliSetupSignInProps = {
  deviceCode: string;
  /** Name of the project the agent works in, already checked to be a plain name. */
  project?: string | null;
  onboardingSessionId?: string | null;
};

/**
 * The screens a signed-in user gets when their coding agent signs in during setup. A member of an organization
 * that already existed confirms on a card that names it. A user whose organization this sign-in just created is
 * connected without a second click. Both end on the card that sends them back to the agent.
 */
export function CliSetupSignIn({ deviceCode, project, onboardingSessionId }: CliSetupSignInProps) {
  const telemetry = useTelemetry();
  const { organization } = useOrganization();
  const { currentEnvironment, environments, switchEnvironment, areEnvironmentsInitialLoading } = useEnvironment();
  const apiKeysQuery = useFetchApiKeys();
  const has = useHasPermission();
  const [isConnecting, setIsConnecting] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [hasAutoConnectFailed, setHasAutoConnectFailed] = useState(false);
  // Shown inside the card: this page has no toasts.
  const [connectError, setConnectError] = useState<string | null>(null);
  const hasAutoConnectStartedRef = useRef(false);

  const developmentEnvironment = useMemo(() => environments?.find((env) => env.name === 'Development'), [environments]);
  const isOnDevelopment = !!developmentEnvironment && currentEnvironment?._id === developmentEnvironment._id;
  const apiKey = isOnDevelopment ? apiKeysQuery.data?.data?.[0]?.key : undefined;
  const canReadApiKeys = has({ permission: PermissionsEnum.API_KEY_READ });
  const isLoading = areEnvironmentsInitialLoading || apiKeysQuery.isLoading || !currentEnvironment || !organization;

  // Read once per organization: approving clears the mark, and the connected card must not turn into the confirm card.
  const organizationId = organization?.id;
  const isNewOrganization = useMemo(
    () => !!organizationId && isCliAuthNewOrganization(deviceCode, organizationId),
    [deviceCode, organizationId]
  );

  useEffect(() => {
    telemetry(TelemetryEvent.CLI_AUTH_PAGE_VIEWED, {
      callerName: CLI_DEVICE_SESSION_NAME_NOVU_SETUP,
      isConnect: false,
      onboardingSessionId,
    });
  }, [onboardingSessionId, telemetry]);

  // The agent works in Development only, so that is the environment whose key it gets.
  useEffect(() => {
    if (developmentEnvironment && currentEnvironment?._id !== developmentEnvironment._id) {
      switchEnvironment(developmentEnvironment.slug ?? developmentEnvironment._id);
    }
  }, [developmentEnvironment, currentEnvironment?._id, switchEnvironment]);

  const blockedReason = (() => {
    if (isLoading) return null;
    if (!canReadApiKeys) return 'You need the api_key:read permission to connect a coding agent.';
    if (!developmentEnvironment) return 'This organization has no Development environment.';
    if (!apiKey) return 'No API key is available in the Development environment.';

    return null;
  })();

  const canConnect = !isLoading && !blockedReason && !!apiKey && isOnDevelopment && !isConnecting && !isConnected;

  const connect = useCallback(
    async ({ withoutConfirm }: { withoutConfirm: boolean }): Promise<boolean> => {
      if (!apiKey || !currentEnvironment) return false;

      setIsConnecting(true);
      setConnectError(null);
      try {
        await approveCliDeviceSession(deviceCode, { apiKey, environmentId: currentEnvironment._id });

        clearPendingCliAuth();
        setIsConnected(true);
        telemetry(TelemetryEvent.CLI_AUTH_APPROVED, {
          callerName: CLI_DEVICE_SESSION_NAME_NOVU_SETUP,
          isConnect: false,
          onboardingSessionId,
          withoutConfirm,
        });

        return true;
      } catch (error) {
        setConnectError(describeConnectError(error));

        return false;
      } finally {
        setIsConnecting(false);
      }
    },
    [apiKey, currentEnvironment, deviceCode, onboardingSessionId, telemetry]
  );

  // Runs once. If it fails, the confirm card shows and the user can try again there.
  useEffect(() => {
    if (!isNewOrganization || !canConnect || hasAutoConnectStartedRef.current) return;

    hasAutoConnectStartedRef.current = true;

    void connect({ withoutConfirm: true }).then((connected) => {
      if (!connected) {
        setHasAutoConnectFailed(true);
      }
    });
  }, [isNewOrganization, canConnect, connect]);

  const organizationName = organization?.name ?? 'your organization';
  const target = `${organizationName} · Development`;

  if (isConnected) {
    return (
      <SignInCard
        title="You’re connected"
        description={
          <>
            Your coding agent is signed in to {target}.
            <br />
            Go back to it to finish setup.
          </>
        }
      >
        <Button asChild variant="secondary" mode="gradient" size="xs" className={DARK_BUTTON_CLASS}>
          <Link to={ROUTES.INBOX_USECASE}>
            Follow along in Novu
            <RiPlayFill aria-hidden className="size-2.5 opacity-60" />
          </Link>
        </Button>
      </SignInCard>
    );
  }

  // A new organization connects by itself: show that, not a button, unless it can't or it failed.
  const isConnectingWithoutConfirm = isNewOrganization && !hasAutoConnectFailed && !blockedReason;

  if (isLoading || isConnectingWithoutConfirm) {
    return (
      <SignInCard title={TITLE} description={describeCliSetupProject(project)}>
        <div className="text-fg-subtle flex h-[34px] items-center gap-2 text-label-xsmall-plus" role="status">
          <RiLoader4Line aria-hidden className="size-4 animate-spin" />
          {isLoading ? 'Loading…' : 'Connecting…'}
        </div>
      </SignInCard>
    );
  }

  return (
    <>
      <SignInCard
        title={TITLE}
        description={
          <>
            {describeCliSetupProject(project)}
            <br />
            It will get access to {target}.
          </>
        }
      >
        {blockedReason ? (
          <div className="text-fg-subtle border-base text-label-xsmall-plus flex w-full items-start gap-2 rounded-lg border border-dashed p-3">
            <RiLockLine aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>{blockedReason}</span>
          </div>
        ) : (
          <div className="flex w-full flex-col gap-3">
            {connectError ? (
              <div
                role="alert"
                className="text-error-base border-error-base/30 bg-error-base/5 text-label-xsmall-plus flex w-full items-start gap-2 rounded-lg border p-3"
              >
                <RiErrorWarningLine aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>{connectError}</span>
              </div>
            ) : null}
            <Button
              variant="secondary"
              mode="gradient"
              size="xs"
              className={DARK_BUTTON_CLASS}
              onClick={() => void connect({ withoutConfirm: false })}
              disabled={!canConnect}
            >
              {isConnecting ? (
                <>
                  <RiLoader4Line aria-hidden className="size-4 animate-spin" />
                  Connecting…
                </>
              ) : (
                <>
                  Connect
                  <RiPlayFill aria-hidden className="size-2.5 opacity-60" />
                </>
              )}
            </Button>
          </div>
        )}
      </SignInCard>
      <p className="w-full text-center text-[13px] leading-5 text-fg-subtle">
        Not {organizationName}?{' '}
        <Link to={ROUTES.SIGNUP_ORGANIZATION_LIST} className="text-primary-base hover:underline">
          Switch organization
        </Link>
      </p>
    </>
  );
}

/**
 * Why the approval failed and what to do, as the card says it. A sign-in that is not found has expired, or it was
 * started for another region: the link belongs to the region the command ran for, and choosing an organization of
 * another region moves the browser to that region's dashboard, where the sign-in does not exist.
 */
function describeConnectError(error: unknown): string {
  if (error instanceof NovuApiError && error.status === 404) {
    return (
      'This sign-in link has expired, or it was started for another region than this organization’s. ' +
      'Run the setup command again in your agent to get a new link, with --region if the organization is not in the US.'
    );
  }

  const reason = error instanceof Error && error.message ? error.message.replace(/\.$/, '') : 'Unable to connect';

  return `${reason}. Run the setup command again in your agent to get a new link.`;
}

type SignInCardProps = {
  title: string;
  description: ReactNode;
  children: ReactNode;
};

/** The card of the sign-in and sign-up forms, for the steps that are not forms. */
function SignInCard({ title, description, children }: SignInCardProps) {
  return (
    <div className="flex w-full flex-col items-center gap-7 rounded-xl bg-white px-9 py-10 shadow-[0px_0px_2px_0px_rgba(0,0,0,0.08),0px_1px_2px_0px_rgba(24,24,27,0.06),0px_0px_0px_1px_rgba(0,0,0,0.03)]">
      <div className="flex flex-col items-center gap-1 text-center">
        <h1 className="text-[17px] font-medium leading-6 text-fg-base">{title}</h1>
        <p className="text-label-xsmall-plus leading-[18px] text-fg-muted">{description}</p>
      </div>
      {children}
    </div>
  );
}

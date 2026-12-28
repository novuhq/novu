import { FeatureFlagsKeysEnum } from '@novu/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useLayoutEffect, useState } from 'react';
import { RiArrowLeftLine, RiArrowRightSLine, RiLoaderLine, RiWebhookLine } from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { AppPortal, SvixProvider } from 'svix-react';
import { type AuditWebhookPortalToken, getAuditWebhookPortalToken, setUpAuditWebhooks } from '@/api/audit-logs';
import { Button } from '@/components/primitives/button';
import {
  SegmentedControl,
  SegmentedControlList,
  SegmentedControlTrigger,
} from '@/components/primitives/segmented-control';
import { INLINE_LINK_CLASS } from '@/components/webhooks/audit-webhooks-links';
import { IS_SELF_HOSTED } from '@/config';
import { useAuth } from '@/context/auth/hooks';
import { useEnvironment } from '@/context/environment/hooks';
import { useAuditLogsGate, useAuditLogsPlanRefusal } from '@/hooks/use-audit-logs-gate';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { requireEnvironment } from '@/hooks/use-fetch-audit-events';
import { QueryKeys } from '@/utils/query-keys';
import { buildRoute, ROUTES } from '@/utils/routes';
import { cn } from '@/utils/ui';
import { AuditLogsNoAccessState, AuditWebhooksUnavailableState } from './audit-logs-states';
import { AuditLogsUpgrade } from './audit-logs-upgrade';
import { type GateState, type PortalState, portalStateOf } from './audit-webhooks-state';

const PORTAL_VIEWS = [
  { value: 'endpoints', label: 'Endpoints', portalPath: '/endpoints' },
  { value: 'logs', label: 'Logs', portalPath: '/messages' },
  { value: 'event-catalog', label: 'Event catalog', portalPath: '/event-types' },
] as const;

type PortalView = (typeof PORTAL_VIEWS)[number]['value'];

/** Where "Learn more" leads: how to set audit webhooks up and what they send, on the docs' audit logs page. */
const AUDIT_WEBHOOKS_DOCS_URL = 'https://docs.novu.co/platform/account/audit-logs#audit-webhooks';

function portalUrl(baseUrl: string, nextPath: string): string {
  try {
    const url = new URL(baseUrl);
    url.searchParams.append('next', nextPath);

    return url.toString();
  } catch {
    return baseUrl;
  }
}

/** The organization's audit webhook portal: its token, whether it is set up yet, and setting it up. */
function useAuditWebhookPortal() {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = [QueryKeys.fetchAuditWebhookPortalToken, currentOrganization?._id];

  const portal = useQuery({
    queryKey,
    queryFn: () => getAuditWebhookPortalToken(requireEnvironment(currentEnvironment)),
    // The page shows its own states: set up when there is no app yet, an error with Try again otherwise.
    meta: { showError: false },
    enabled: Boolean(currentEnvironment && currentOrganization),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const setUp = useMutation({
    mutationFn: () => setUpAuditWebhooks(requireEnvironment(currentEnvironment)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  return { portal, setUp };
}

/**
 * The organization's audit webhooks on Cloud: Svix's own portal on the organization's audit app, apart from each
 * environment's Webhooks page. Owners and admins set them up once; nothing is sent before that. The page checks the
 * plan, role and deployment the way the Events tab does before it asks for the portal, so a direct link shows what
 * navigating here would.
 */
export function AuditWebhooks() {
  const planRefusal = useAuditLogsPlanRefusal();
  const gate = useAuditLogsGate({ isRefusedByPlan: planRefusal.isRefused });

  if (gate.state === 'community') {
    return <AuditLogsUpgrade edition="community" />;
  }

  if (gate.state === 'upgrade') {
    return <AuditLogsUpgrade edition="cloud" apiServiceLevel={gate.apiServiceLevel} />;
  }

  if (gate.state === 'open' && !IS_SELF_HOSTED) {
    return <OpenAuditWebhooks onRefusedByPlan={planRefusal.refuse} />;
  }

  // Audit webhooks are part of Cloud: a self-hosted install that reads its audit log has none.
  return (
    <AuditWebhooksPage state={gate.state === 'open' ? 'unavailable' : gate.state}>
      <GateScreen state={gate.state === 'open' ? 'unavailable' : gate.state} />
    </AuditWebhooksPage>
  );
}

function OpenAuditWebhooks({ onRefusedByPlan }: { onRefusedByPlan: () => void }) {
  const [view, setView] = useState<PortalView>('endpoints');
  const { portal, setUp } = useAuditWebhookPortal();
  const state = portalStateOf(portal);
  const activeView = PORTAL_VIEWS.find((option) => option.value === view) ?? PORTAL_VIEWS[0];

  // The plan changed while the tab was open: the tab reads it again and shows what audit logs offer, as a reload would.
  useLayoutEffect(() => {
    if (state === 'upgrade') {
      onRefusedByPlan();
    }
  }, [state, onRefusedByPlan]);

  if (state === 'upgrade') {
    return null;
  }

  return (
    <AuditWebhooksPage
      state={state}
      actions={
        state === 'portal' && (
          <SegmentedControl value={view} onValueChange={(value) => setView(value as PortalView)}>
            <SegmentedControlList className="w-auto">
              {PORTAL_VIEWS.map((option) => (
                <SegmentedControlTrigger key={option.value} value={option.value} className="px-3 text-xs">
                  {option.label}
                </SegmentedControlTrigger>
              ))}
            </SegmentedControlList>
          </SegmentedControl>
        )
      }
    >
      {state === 'portal' && portal.data && <AuditWebhookPortal token={portal.data} path={activeView.portalPath} />}
      {state === 'set-up' && (
        <SetUpAuditWebhooks isPending={setUp.isPending} error={setUp.error?.message} onSetUp={() => setUp.mutate()} />
      )}
      {state === 'error' && <PortalError message={portal.error?.message} onRetry={() => portal.refetch()} />}
      {(state === 'loading' || state === 'no-access' || state === 'unavailable') && <GateScreen state={state} />}
    </AuditWebhooksPage>
  );
}

/** The page around each state: the way back to the audit log, what these webhooks are, and the state itself. */
function AuditWebhooksPage({
  state,
  actions,
  children,
}: {
  state: PortalState;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { currentEnvironment } = useEnvironment();
  const backTo = currentEnvironment?.slug
    ? buildRoute(ROUTES.ACTIVITY_AUDIT_LOGS, { environmentSlug: currentEnvironment.slug })
    : ROUTES.ROOT;

  return (
    <div className="flex h-full flex-col gap-3 p-2.5">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <div className="text-label-sm flex items-center gap-1.5">
            <Link
              to={backTo}
              className="text-text-sub hover:text-text-strong flex items-center gap-1 transition-colors duration-150"
            >
              <RiArrowLeftLine className="size-4" />
              Audit logs
            </Link>
            <span className="text-text-soft">/</span>
            <span className="text-text-strong">Webhooks</span>
          </div>
          <p className="text-paragraph-xs text-text-soft">
            Only for audit events, across your organization. Separate from your <EnvironmentWebhooksLink />, which send
            each environment's notification events, such as message delivered.{' '}
            <a href={AUDIT_WEBHOOKS_DOCS_URL} target="_blank" rel="noopener noreferrer" className={INLINE_LINK_CLASS}>
              Learn more
            </a>
          </p>
        </div>
        {actions}
      </div>

      {/* A CSS fade, as on the Audit logs tab: Motion's opacity fades end on a frame that blinks. */}
      <div
        key={state}
        className={cn(
          'border-stroke-soft bg-bg-white flex min-h-[calc(100vh-240px)] flex-1 flex-col overflow-hidden rounded-lg border',
          'animate-in fade-in-0 duration-150 ease-out motion-reduce:animate-none'
        )}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * "environment webhooks", linked to the environment's Webhooks page where the dashboard has one. That page sends one
 * environment's notification events; audit webhooks are set up apart from it, once for the whole organization.
 */
export function EnvironmentWebhooksLink() {
  const { currentEnvironment } = useEnvironment();
  const isWebhooksPageEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_WEBHOOKS_MANAGEMENT_ENABLED);

  if (!isWebhooksPageEnabled || !currentEnvironment?.slug) {
    return 'environment webhooks';
  }

  return (
    <Link
      to={buildRoute(ROUTES.WEBHOOKS_ENDPOINTS, { environmentSlug: currentEnvironment.slug })}
      className={INLINE_LINK_CLASS}
    >
      environment webhooks
    </Link>
  );
}

function GateScreen({ state }: { state: GateState }) {
  const { currentOrganization } = useAuth();
  const { currentEnvironment } = useEnvironment();

  if (state === 'no-access') {
    return <AuditLogsNoAccessState organizationName={currentOrganization?.name} />;
  }

  if (state === 'unavailable') {
    return (
      <AuditWebhooksUnavailableState
        backTo={
          currentEnvironment?.slug
            ? buildRoute(ROUTES.ACTIVITY_AUDIT_LOGS, { environmentSlug: currentEnvironment.slug })
            : ROUTES.ROOT
        }
      />
    );
  }

  return (
    <div className="flex flex-1 items-center justify-center">
      <RiLoaderLine className="text-text-soft size-5 animate-spin" />
    </div>
  );
}

function AuditWebhookPortal({ token, path }: { token: AuditWebhookPortalToken; path: string }) {
  return (
    <SvixProvider token={token.token} appId={token.appId}>
      <AppPortal url={portalUrl(token.url, path)} fullSize />
    </SvixProvider>
  );
}

function PortalError({ message, onRetry }: { message?: string; onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <p className="text-label-sm text-text-strong">Couldn’t open audit webhooks</p>
      {message && <p className="text-paragraph-xs text-text-soft">{message}</p>}
      <Button variant="secondary" mode="outline" size="xs" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

function SetUpAuditWebhooks({
  isPending,
  error,
  onSetUp,
}: {
  isPending: boolean;
  error?: string;
  onSetUp: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <span className="border-stroke-soft bg-bg-weak text-text-sub flex size-10 items-center justify-center rounded-lg border">
        <RiWebhookLine className="size-5" />
      </span>
      <div className="flex max-w-[340px] flex-col gap-1">
        <h3 className="text-label-md text-text-strong">Audit log webhooks</h3>
        <p className="text-paragraph-sm text-text-soft">
          Send each audit event to Splunk, Datadog or your own URL. Separate from your <EnvironmentWebhooksLink />,
          which send each environment's notification events, such as message delivered.
        </p>
      </div>
      <Button
        variant="primary"
        mode="gradient"
        size="xs"
        isLoading={isPending}
        trailingIcon={RiArrowRightSLine}
        onClick={onSetUp}
      >
        Set up webhooks
      </Button>
      {error && <p className="text-paragraph-xs text-error-base">{error}</p>}
    </div>
  );
}

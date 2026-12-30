import { FeatureFlagsKeysEnum } from '@novu/shared';
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ActivityFeedContent } from '@/components/activity/activity-feed-content';
import { AuditLogsContent } from '@/components/audit-logs/audit-logs-content';
import { AuditWebhooks } from '@/components/audit-logs/audit-webhooks';
import { ConversationsContent } from '@/components/conversations/conversations-content';
import { DashboardLayout } from '@/components/dashboard-layout';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/primitives/tabs';
import { useEnvironment } from '@/context/environment/hooks';
import { useAreConversationalAgentsAvailable } from '@/hooks/use-are-conversational-agents-available';
import { useFeatureFlag, useLaunchDarklyIdentified } from '@/hooks/use-feature-flag';
import { useTelemetry } from '@/hooks/use-telemetry';
import { buildRoute, ROUTES } from '@/utils/routes';
import { TelemetryEvent } from '@/utils/telemetry';
import { RequestsTable } from '../components/http-logs/logs-table';
import { PageMeta } from '../components/page-meta';

export function ActivityFeed() {
  const isHttpLogsPageEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_HTTP_LOGS_PAGE_ENABLED, false);
  const isAuditLogsEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_AUDIT_LOGS_ENABLED, false);
  const areFlagsLoaded = useLaunchDarklyIdentified();
  const areAgentsAvailable = useAreConversationalAgentsAvailable();
  const { currentEnvironment } = useEnvironment();
  const location = useLocation();
  const navigate = useNavigate();
  const track = useTelemetry();

  const getCurrentTab = () => {
    if (location.pathname.includes('/activity/conversations')) {
      if (!areAgentsAvailable) {
        return 'workflow-runs';
      }

      return 'conversations';
    }

    if (location.pathname.includes('/activity/requests')) {
      return 'requests';
    }

    if (location.pathname.includes('/activity/audit-logs')) {
      return isAuditLogsEnabled ? 'audit-logs' : 'workflow-runs';
    }

    if (location.pathname.includes('/activity/workflow-runs')) {
      return 'workflow-runs';
    }

    if (location.pathname.includes('/activity-feed')) {
      return 'workflow-runs';
    }

    return 'workflow-runs';
  };

  const currentTab = getCurrentTab();
  const tabsListRef = useRef<HTMLDivElement>(null);

  // On a phone the tabs are wider than the page and scroll sideways, so the open one is brought into view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these change which tab is open and where it sits
  useEffect(() => {
    tabsListRef.current
      ?.querySelector('[role="tab"][data-state="active"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [currentTab, areAgentsAvailable, isHttpLogsPageEnabled]);

  const handleTabChange = (value: string) => {
    if (!currentEnvironment?.slug) return;

    if (value === 'requests') {
      navigate(buildRoute(ROUTES.ACTIVITY_REQUESTS, { environmentSlug: currentEnvironment.slug }));
    } else if (value === 'conversations') {
      navigate(buildRoute(ROUTES.ACTIVITY_CONVERSATIONS, { environmentSlug: currentEnvironment.slug }));
    } else if (value === 'workflow-runs') {
      navigate(buildRoute(ROUTES.ACTIVITY_WORKFLOW_RUNS, { environmentSlug: currentEnvironment.slug }));
    } else if (value === 'audit-logs') {
      navigate(buildRoute(ROUTES.ACTIVITY_AUDIT_LOGS, { environmentSlug: currentEnvironment.slug }));
    }
  };

  const isAuditWebhooksView = location.pathname.includes('/activity/audit-logs/webhooks');

  useEffect(() => {
    if (isHttpLogsPageEnabled && location.pathname.includes('/activity-feed') && currentEnvironment?.slug) {
      const newPath = buildRoute(ROUTES.ACTIVITY_WORKFLOW_RUNS, { environmentSlug: currentEnvironment.slug });
      navigate(`${newPath}${location.search}`, {
        replace: true,
      });
    }
  }, [isHttpLogsPageEnabled, location.pathname, location.search, currentEnvironment?.slug, navigate]);

  useEffect(() => {
    if (!areAgentsAvailable && location.pathname.includes('/activity/conversations') && currentEnvironment?.slug) {
      const fallbackPath = buildRoute(ROUTES.ACTIVITY_WORKFLOW_RUNS, { environmentSlug: currentEnvironment.slug });
      navigate(`${fallbackPath}${location.search}`, { replace: true });
    }
  }, [areAgentsAvailable, location.pathname, location.search, currentEnvironment?.slug, navigate]);

  useEffect(() => {
    if (!isHttpLogsPageEnabled && location.pathname.includes('/activity/requests') && currentEnvironment?.slug) {
      const fallbackPath = buildRoute(ROUTES.ACTIVITY_WORKFLOW_RUNS, { environmentSlug: currentEnvironment.slug });
      navigate(fallbackPath, { replace: true });
    }
  }, [isHttpLogsPageEnabled, location.pathname, currentEnvironment?.slug, navigate]);

  useEffect(() => {
    // The flag is the organization's, so wait for it before sending a link to the tab elsewhere.
    if (
      areFlagsLoaded &&
      !isAuditLogsEnabled &&
      location.pathname.includes('/activity/audit-logs') &&
      currentEnvironment?.slug
    ) {
      const fallbackPath = buildRoute(ROUTES.ACTIVITY_WORKFLOW_RUNS, { environmentSlug: currentEnvironment.slug });
      navigate(fallbackPath, { replace: true });
    }
  }, [areFlagsLoaded, isAuditLogsEnabled, location.pathname, currentEnvironment?.slug, navigate]);

  useEffect(() => {
    if (currentTab === 'requests') {
      track(TelemetryEvent.REQUEST_LOGS_PAGE_VISIT);
    }
  }, [currentTab, track]);

  return (
    <>
      <PageMeta title="Activity Feed" />
      <DashboardLayout
        headerStartItems={
          <h1 className="text-foreground-950 flex items-center gap-1">
            <span>Activity Feed</span>
          </h1>
        }
      >
        <Tabs value={currentTab} onValueChange={handleTabChange} className="-mx-2 flex min-h-0 flex-1 flex-col">
          <TabsList
            ref={tabsListRef}
            variant="regular"
            className="nv-no-scrollbar shrink-0 scroll-px-3.5 border-t-0 max-md:overflow-x-auto"
          >
            <TabsTrigger value="workflow-runs" variant="regular" size="lg">
              Workflow Runs
            </TabsTrigger>
            {areAgentsAvailable && (
              <TabsTrigger value="conversations" variant="regular" size="lg">
                Agent conversations
              </TabsTrigger>
            )}
            {isHttpLogsPageEnabled && (
              <TabsTrigger value="requests" variant="regular" size="lg">
                Requests
              </TabsTrigger>
            )}
            {isAuditLogsEnabled && (
              <TabsTrigger value="audit-logs" variant="regular" size="lg">
                Audit logs
              </TabsTrigger>
            )}
          </TabsList>
          <TabsContent value="workflow-runs" className="min-h-0 flex-1">
            <ActivityFeedContent />
          </TabsContent>
          {areAgentsAvailable && (
            <TabsContent value="conversations" className="min-h-0 flex-1">
              <ConversationsContent />
            </TabsContent>
          )}
          <TabsContent value="requests" className="min-h-0 flex-1">
            <RequestsTable />
          </TabsContent>
          {isAuditLogsEnabled && (
            <TabsContent value="audit-logs" className="min-h-0 flex-1">
              {isAuditWebhooksView ? <AuditWebhooks /> : <AuditLogsContent />}
            </TabsContent>
          )}
        </Tabs>
      </DashboardLayout>
    </>
  );
}

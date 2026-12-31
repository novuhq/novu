import { motion } from 'motion/react';
import { ReactElement, useEffect, useState } from 'react';
import { RiChat3Line, RiNotification3Line } from 'react-icons/ri';
import { ConnectMcpDialog } from '../components/connect-mcp/connect-mcp-dialog';
import { DashboardLayout } from '../components/dashboard-layout';
import { PageMeta } from '../components/page-meta';
import { ConnectMcpCard } from '../components/welcome/home/connect-mcp-card';
import { buildConnectMcpPrompt, buildGoLivePrompts } from '../components/welcome/home/get-started-prompts';
import { GetStartedStepsCard } from '../components/welcome/home/get-started-steps-card';
import { GoLiveCards } from '../components/welcome/home/go-live-cards';
import { SetupStepsCard } from '../components/welcome/home/setup-steps-card';
import { useGetStartedSetup } from '../components/welcome/home/use-get-started-setup';
import { useWelcomeSetup } from '../components/welcome/home/use-welcome-setup';
import { WelcomeBanner } from '../components/welcome/home/welcome-banner';
import { WelcomeHeading } from '../components/welcome/home/welcome-heading';
import { GetStartedSidebar, WelcomeSidebar } from '../components/welcome/home/welcome-sidebar';
import { useIsAgentSetupOnboardingEnabled } from '../hooks/use-is-agent-setup-onboarding-enabled';
import { useTelemetry } from '../hooks/use-telemetry';
import { apiHostnameManager } from '../utils/api-hostname-manager';
import { TelemetryEvent } from '../utils/telemetry';

const sectionVariants = {
  hidden: { opacity: 0, y: 12 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.4, ease: [0.16, 1, 0.3, 1] },
  },
};

const pageVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.08, delayChildren: 0.05 },
  },
};

export function WelcomePage(): ReactElement {
  const telemetry = useTelemetry();
  const { variant, steps, showWorkflowsBanner, showAgentsBanner, goToWorkflows, goToAgentsSetup, openDocs } =
    useWelcomeSetup();

  // The agent setup onboarding ends on this page, so with it on the product path gets the Get started screen: the
  // steps from the first notification to Production. The agents path and self-hosted keep the page they have.
  const isAgentSetupOnboardingEnabled = useIsAgentSetupOnboardingEnabled();
  const isGetStarted = isAgentSetupOnboardingEnabled && variant === 'standard';
  const getStarted = useGetStartedSetup({ enabled: isGetStarted });
  const [isConnectMcpOpen, setIsConnectMcpOpen] = useState(false);
  const pageVariant = isGetStarted ? 'get-started' : variant;

  useEffect(() => {
    telemetry(TelemetryEvent.WELCOME_PAGE_VIEWED, { variant: pageVariant });
  }, [telemetry, pageVariant]);

  const openConnectMcp = () => {
    getStarted.trackConnectMcpOpened();
    setIsConnectMcpOpen(true);
  };

  if (isGetStarted) {
    return (
      <>
        <PageMeta title="Get Started with Novu" />
        <DashboardLayout>
          <motion.div
            className="mx-auto flex w-full max-w-[1400px] flex-col gap-2.5 p-2.5"
            variants={pageVariants}
            initial="hidden"
            animate="show"
          >
            <motion.div variants={sectionVariants}>
              <WelcomeHeading subtitle="Let's get you to Production." />
            </motion.div>

            <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-[minmax(0,1fr)_375px]">
              <div className="flex min-w-0 flex-col gap-2.5">
                <motion.div variants={sectionVariants}>
                  <GetStartedStepsCard
                    steps={getStarted.steps}
                    isLoading={getStarted.isLoading}
                    onAction={getStarted.runStepAction}
                    onPromptCopied={getStarted.trackPromptCopied}
                    onLearnMore={getStarted.openDocs}
                  />
                </motion.div>
                <motion.div variants={sectionVariants}>
                  <GoLiveCards
                    prompts={buildGoLivePrompts({
                      apiUrl: apiHostnameManager.getHostname(),
                      workflowId: getStarted.workflowId,
                    })}
                    onPromptCopied={getStarted.trackPromptCopied}
                  />
                </motion.div>
              </div>

              <motion.div variants={sectionVariants}>
                <GetStartedSidebar>
                  <ConnectMcpCard
                    prompt={buildConnectMcpPrompt(apiHostnameManager.getHostname())}
                    onConnect={openConnectMcp}
                    onPromptCopied={() => getStarted.trackPromptCopied('connect-mcp')}
                  />
                </GetStartedSidebar>
              </motion.div>
            </div>
          </motion.div>
        </DashboardLayout>
        <ConnectMcpDialog open={isConnectMcpOpen} onOpenChange={setIsConnectMcpOpen} source="get-started" />
      </>
    );
  }

  return (
    <>
      <PageMeta title="Get Started with Novu" />
      <DashboardLayout>
        <motion.div className="flex flex-col gap-2.5 p-2.5" variants={pageVariants} initial="hidden" animate="show">
          <motion.div variants={sectionVariants}>
            <WelcomeHeading />
          </motion.div>

          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-[minmax(0,1fr)_375px]">
            <div className="flex min-w-0 flex-col gap-2.5">
              <motion.div variants={sectionVariants}>
                <SetupStepsCard steps={steps} onLearnMore={openDocs} />
              </motion.div>

              {showWorkflowsBanner ? (
                <motion.div variants={sectionVariants}>
                  <WelcomeBanner
                    badgeLabel="Notifications"
                    badgeIcon={RiNotification3Line}
                    badgeColorClassName="text-[#fb3748]"
                    badgeBackgroundClassName="bg-primary-alpha-10"
                    title="Send transactional notifications with Workflows"
                    description="Trigger product events, orchestrate delivery across channels, and optionally connect notifications to your agents for follow-up conversations."
                    ctaLabel="Setup workflows"
                    onCtaClick={goToWorkflows}
                  />
                </motion.div>
              ) : null}

              {showAgentsBanner ? (
                <motion.div variants={sectionVariants}>
                  <WelcomeBanner
                    badgeLabel="Conversations"
                    badgeIcon={RiChat3Line}
                    badgeColorClassName="text-[#7d52f4]"
                    badgeBackgroundClassName="bg-[rgba(125,82,244,0.1)]"
                    title="Setup agents to let your users respond to the notifications."
                    description="Workflows can notify users when something happens, and with agents, your users can respond to those notifications and get a response back or take action."
                    ctaLabel="Setup agents"
                    onCtaClick={goToAgentsSetup}
                    learnMore={{ onClick: openDocs }}
                  />
                </motion.div>
              ) : null}
            </div>

            <motion.div variants={sectionVariants}>
              <WelcomeSidebar />
            </motion.div>
          </div>
        </motion.div>
      </DashboardLayout>
    </>
  );
}

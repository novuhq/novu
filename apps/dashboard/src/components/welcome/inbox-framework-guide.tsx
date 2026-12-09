import { IEnvironment } from '@novu/shared';
import { motion } from 'motion/react';
import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IS_AI_FEATURES_ENABLED } from '@/config';
import { useInboxAuth } from '../../hooks/use-inbox-auth';
import { useTelemetry } from '../../hooks/use-telemetry';
import { buildRoute, ROUTES } from '../../utils/routes';
import { TelemetryEvent } from '../../utils/telemetry';
import { Framework, getFrameworks } from './framework-guides.instructions';
import { FrameworkGrid } from './inbox-framework-guide/framework-grid';
import { HeaderSection } from './inbox-framework-guide/header-section';
import { updateFrameworkCode } from './inbox-framework-guide/helpers';
import { InstructionsPanel } from './inbox-framework-guide/instructions-panel';
import type { InstallationMethod } from './inbox-framework-guide/types';

const FRAMEWORKS_WITH_MANUAL_ONLY = ['Remix', 'Native', 'Angular', 'JavaScript'];
const FRAMEWORKS_WITH_INSTALLATION_TABS = ['Next.js', 'React'];

const CONTAINER_VARIANTS = {
  hidden: {},
  show: {
    transition: {
      staggerChildren: 0.05,
      delayChildren: 0.1,
    },
  },
};

interface InboxFrameworkGuideProps {
  currentEnvironment: IEnvironment | undefined;
  subscriberId: string;
  primaryColor: string;
  foregroundColor: string;
  backendUrl?: string;
  socketUrl?: string;
}

export function InboxFrameworkGuide({
  currentEnvironment,
  subscriberId,
  primaryColor,
  foregroundColor,
}: InboxFrameworkGuideProps) {
  const track = useTelemetry();
  const navigate = useNavigate();

  const defaultInstallationMethod: InstallationMethod = IS_AI_FEATURES_ENABLED ? 'ai-assist' : 'manual';
  const auth = useInboxAuth(currentEnvironment);
  const frameworks =
    getFrameworks({
      installationMethod: defaultInstallationMethod,
      applicationIdentifier: currentEnvironment?.identifier,
      subscriberId,
      auth,
    }) || [];

  const [selectedFrameworkName, setSelectedFrameworkName] = useState<string>(() => {
    return frameworks.find((f) => f.selected)?.name ?? frameworks[0]?.name ?? '';
  });
  const [installationMethod, setInstallationMethod] = useState<InstallationMethod>(defaultInstallationMethod);

  const effectiveInstallationMethod = useMemo<InstallationMethod>(
    () => (FRAMEWORKS_WITH_MANUAL_ONLY.includes(selectedFrameworkName) ? 'manual' : installationMethod),
    [selectedFrameworkName, installationMethod]
  );

  const currentFrameworks = useMemo(
    () =>
      getFrameworks({
        installationMethod: effectiveInstallationMethod,
        applicationIdentifier: currentEnvironment?.identifier,
        subscriberId,
        auth,
      }),
    [effectiveInstallationMethod, currentEnvironment?.identifier, subscriberId, auth]
  );
  const updatedFrameworks = useMemo(() => {
    if (!currentEnvironment?.identifier || !subscriberId) return currentFrameworks;
    return currentFrameworks.map((framework) =>
      updateFrameworkCode(framework, currentEnvironment.identifier, subscriberId, primaryColor, foregroundColor)
    );
  }, [currentFrameworks, currentEnvironment?.identifier, subscriberId, primaryColor, foregroundColor]);

  const selectedFramework = useMemo(
    () => updatedFrameworks.find((f) => f.name === selectedFrameworkName) || updatedFrameworks[0],
    [updatedFrameworks, selectedFrameworkName]
  );

  const handleFrameworkSelect = useCallback(
    (framework: Framework) => {
      track(TelemetryEvent.INBOX_FRAMEWORK_SELECTED, { framework: framework.name });
      setSelectedFrameworkName(framework.name);

      if (FRAMEWORKS_WITH_MANUAL_ONLY.includes(framework.name)) {
        setInstallationMethod('manual');
      } else if (IS_AI_FEATURES_ENABLED && FRAMEWORKS_WITH_INSTALLATION_TABS.includes(framework.name)) {
        setInstallationMethod('ai-assist');
      }
    },
    [track]
  );

  const handleInstallationMethodChange = useCallback((method: InstallationMethod) => {
    setInstallationMethod(method);
  }, []);

  const showInstallationTabs = useMemo(
    () => IS_AI_FEATURES_ENABLED && FRAMEWORKS_WITH_INSTALLATION_TABS.includes(selectedFrameworkName),
    [selectedFrameworkName]
  );

  if (frameworks.length === 0) {
    return null;
  }

  return (
    <>
      <HeaderSection />

      <motion.div variants={CONTAINER_VARIANTS} initial="hidden" animate="show" className="flex flex-col gap-6 px-6">
        <div className="flex flex-col gap-4">
          <FrameworkGrid
            frameworks={currentFrameworks}
            selectedFrameworkName={selectedFrameworkName}
            onSelect={handleFrameworkSelect}
          />
        </div>

        <div className="flex flex-col gap-3">
          <InstructionsPanel
            selectedFramework={selectedFramework}
            installationMethod={effectiveInstallationMethod}
            showInstallationTabs={showInstallationTabs}
            onMethodChange={handleInstallationMethodChange}
            footer={
              <button
                type="button"
                onClick={() => {
                  track(TelemetryEvent.SKIP_ONBOARDING_CLICKED, {
                    usecase: 'inbox',
                    skippedFrom: 'inbox-embed-setup-later',
                  });
                  navigate(buildRoute(ROUTES.WELCOME, { environmentSlug: currentEnvironment?.slug ?? '' }));
                }}
                className="text-foreground-400 hover:text-foreground-600 cursor-pointer text-sm transition-colors"
              >
                Skip, I'll set up later
              </button>
            }
          />
        </div>
      </motion.div>
    </>
  );
}

import { useClerk } from '@clerk/react';
import { useCallback, useMemo } from 'react';
import { OrganizationPicker } from '@/components/auth/organization-picker';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { useIsAgentSetupOnboardingEnabled } from '@/hooks/use-is-agent-setup-onboarding-enabled';
import {
  markCliAuthNewOrganization,
  readPendingCliSetupSignIn,
  resolvePendingCliAuthReturnUrl,
} from '@/utils/cli-auth-pending';
import { resolvePendingConnectClaimReturnUrl } from '@/utils/connect-claim-pending';
import { readPendingProductType } from '@/utils/product-type-pending';
import { getPostOrgCreateRoute } from '../../utils/onboarding-redirect';
import { ROUTES } from '../../utils/routes';
import { UsecasePlaygroundHeader } from '../usecase-playground-header';
import { AuthCard } from './auth-card';
import { AuthSplitLayout } from './auth-split-layout';
import { OrganizationStory } from './organization-story';

const HEADER_CONFIG = {
  title: 'Create an organization',
  description: 'Create an organization to get started',
  showSkipButton: false,
  showBackButton: false,
  showStepper: false,
} as const;

const ILLUSTRATION_CONFIG = {
  src: '/images/auth/ui-org.svg',
  alt: 'Novu dashboard overview',
  className: 'opacity-70',
} as const;

interface FormContainerProps {
  children: React.ReactNode;
}

interface IllustrationProps {
  src: string;
  alt: string;
  className?: string;
}

function FormContainer({ children }: FormContainerProps) {
  return (
    <div className="flex w-full items-center p-6 md:min-w-[564px] md:max-w-[564px] md:p-[60px]">
      <div className="flex w-full flex-col gap-[4px]">{children}</div>
    </div>
  );
}

function OrganizationForm() {
  const clerk = useClerk();

  const pendingCliAuthReturnUrl = useMemo(() => resolvePendingCliAuthReturnUrl(), []);
  const pendingConnectClaimReturnUrl = useMemo(() => resolvePendingConnectClaimReturnUrl(), []);
  const pendingProductType = useMemo(() => readPendingProductType(), []);
  const afterCreateUrl =
    pendingConnectClaimReturnUrl ?? pendingCliAuthReturnUrl ?? getPostOrgCreateRoute(pendingProductType);
  const afterSelectUrl = pendingConnectClaimReturnUrl ?? pendingCliAuthReturnUrl ?? ROUTES.ENV;

  // A user who signed up from their coding agent gets their organization without a step, as the prompt promised.
  const isAgentSetupOnboardingEnabled = useIsAgentSetupOnboardingEnabled();
  const pendingCliSetupSignIn = useMemo(() => readPendingCliSetupSignIn(), []);
  const cliSetupDeviceCode =
    isAgentSetupOnboardingEnabled && !pendingConnectClaimReturnUrl ? pendingCliSetupSignIn?.deviceCode : undefined;

  const handleOrganizationAutoCreated = useCallback(
    (externalOrganizationId: string) => {
      if (cliSetupDeviceCode) {
        markCliAuthNewOrganization(cliSetupDeviceCode, externalOrganizationId);
      }
    },
    [cliSetupDeviceCode]
  );

  const handleSignOut = useCallback(async () => {
    const fallbackUrl = ROUTES.SIGN_IN;

    try {
      await clerk.signOut({ redirectUrl: fallbackUrl });
    } catch (error) {
      console.error('Failed to sign out via Clerk', error);
      const message = error instanceof Error ? error.message : 'Please try again.';
      showErrorToast(`Unable to sign out. ${message}`, 'Sign out failed');
      // Safe fallback so the user isn't stranded on the org-picker if Clerk's redirect never runs.
      window.location.assign(fallbackUrl);
    }
  }, [clerk]);

  return (
    <OrganizationPicker
      afterCreateOrganizationUrl={afterCreateUrl}
      afterSelectOrganizationUrl={afterSelectUrl}
      autoCreateFirstOrganization={!!cliSetupDeviceCode}
      restrictToCurrentRegion={!!pendingCliSetupSignIn && !pendingConnectClaimReturnUrl}
      onOrganizationAutoCreated={handleOrganizationAutoCreated}
      onSignOut={handleSignOut}
    />
  );
}

function OrganizationFormSection() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <FormContainer>
        <OrganizationForm />
      </FormContainer>
    </div>
  );
}

function Illustration({ src, alt, className }: IllustrationProps) {
  return (
    <div className="w-full max-w-[564px]">
      <img src={src} alt={alt} className={className} />
    </div>
  );
}

function IllustrationSection() {
  return (
    <div className="hidden flex-1 items-center justify-center md:flex">
      <Illustration {...ILLUSTRATION_CONFIG} />
    </div>
  );
}

function MainContent() {
  return (
    <div className="flex flex-1 flex-col md:flex-row">
      <OrganizationFormSection />
      <IllustrationSection />
    </div>
  );
}

function PageHeader() {
  return <UsecasePlaygroundHeader {...HEADER_CONFIG} />;
}

function PageContent() {
  return (
    <div className="flex flex-1 flex-col overflow-hidden pb-3">
      <PageHeader />
      <MainContent />
    </div>
  );
}

export default function OrganizationCreate() {
  const isAgentSetupOnboardingEnabled = useIsAgentSetupOnboardingEnabled();

  if (!isAgentSetupOnboardingEnabled) {
    return (
      <div className="flex w-full flex-1 flex-row items-center justify-center">
        <AuthCard>
          <PageContent />
        </AuthCard>
      </div>
    );
  }

  return (
    <AuthSplitLayout story={<OrganizationStory />} showFooterLinks={false}>
      <OrganizationForm />
    </AuthSplitLayout>
  );
}

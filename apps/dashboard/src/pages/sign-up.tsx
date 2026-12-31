import { SignUp as SignUpForm, useAuth } from '@clerk/react';
import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AuthSideBanner } from '@/components/auth/auth-side-banner';
import { AuthFormLoader, AuthSplitLayout } from '@/components/auth/auth-split-layout';
import { RegionPicker } from '@/components/auth/region-picker';
import { PageMeta } from '@/components/page-meta';
import { IS_CLOUD } from '@/config';
import { useSegment } from '@/context/segment';
import { useIsAgentSetupOnboardingEnabled } from '@/hooks/use-is-agent-setup-onboarding-enabled';
import { clerkSignupAppearance, clerkSignupRedesignAppearance } from '@/utils/clerk-appearance';
import { appendRedirectUrlParam, readCliAuthReturnUrl } from '@/utils/cli-auth-pending';
import { storePendingConnectClaimFromRedirectUrl } from '@/utils/connect-claim-pending';
import { readClerkRedirectUrlParam } from '@/utils/product-auth-urls';
import { capturePendingProductType } from '@/utils/product-type-pending';
import { ROUTES } from '@/utils/routes';
import { TelemetryEvent } from '@/utils/telemetry';
import { getReferrer, getUtmParams } from '@/utils/tracking';

// Both match on the parent, which holds Clerk's card as soon as there is one.
const SHOWN_WITHOUT_CLERK_CARD = 'hidden [:not(:has(.cl-cardBox))>&]:flex';
const HIDDEN_WITHOUT_CLERK_CARD = 'w-full [:not(:has(.cl-cardBox))>&]:hidden';

export const SignUpPage = () => {
  const isAgentSetupOnboardingEnabled = useIsAgentSetupOnboardingEnabled();
  const segment = useSegment();
  const { isSignedIn, isLoaded } = useAuth();
  const [searchParams] = useSearchParams();

  // Persist pending CLI auth and connect claim from inbound redirect_url; org creation still runs first.
  useEffect(() => {
    readCliAuthReturnUrl(searchParams);
    storePendingConnectClaimFromRedirectUrl(readClerkRedirectUrlParam(searchParams));
    capturePendingProductType(searchParams);
  }, [searchParams]);

  useEffect(() => {
    const utmParams = getUtmParams();
    const referrer = getReferrer();

    segment.track(TelemetryEvent.SIGN_UP_PAGE_VIEWED, {
      ...utmParams,
      referrer,
    });
  }, []);

  // The agents `product_type` choice rides on sessionStorage (captured above), not the Clerk link:
  // Clerk's <SignUp> renders its sign-in link with hash routing and mangles any query we inject here.
  const signInUrlWithRedirect = useMemo(() => {
    const redirectUrl = readClerkRedirectUrlParam(searchParams);

    if (redirectUrl) {
      return appendRedirectUrlParam(ROUTES.SIGN_IN, redirectUrl);
    }

    return ROUTES.SIGN_IN;
  }, [searchParams]);

  // Mount no form while redirecting a signed-in user. The new layout stays up with a spinner, so the page does not
  // go blank between the sign-up form and the organization step.
  if (isLoaded && isSignedIn) {
    if (!isAgentSetupOnboardingEnabled) {
      return null;
    }

    return (
      <AuthSplitLayout>
        <PageMeta title="Sign up for Novu" />
        <AuthFormLoader className="flex" />
      </AuthSplitLayout>
    );
  }

  if (!isAgentSetupOnboardingEnabled) {
    return (
      <div className="flex min-h-screen w-full flex-col md:max-w-[1120px] md:flex-row md:gap-10 xl:gap-36">
        <PageMeta title="Sign up for Novu" />
        <div className="w-full shrink-0 md:w-auto">
          <AuthSideBanner />
        </div>
        <div className="flex flex-1 justify-center items-center px-4 py-0 sm:py-0 xl:justify-end md:px-0">
          <div className="flex w-full max-w-[400px] flex-col items-start justify-start gap-[18px]">
            <SignUpForm
              path={ROUTES.SIGN_UP}
              signInUrl={signInUrlWithRedirect}
              appearance={clerkSignupAppearance}
              forceRedirectUrl={ROUTES.SIGNUP_ORGANIZATION_LIST}
            />
            {IS_CLOUD && <RegionPicker />}
          </div>
        </div>
      </div>
    );
  }

  return (
    <AuthSplitLayout>
      <PageMeta title="Sign up for Novu" />
      <SignUpForm
        path={ROUTES.SIGN_UP}
        signInUrl={signInUrlWithRedirect}
        appearance={clerkSignupRedesignAppearance}
        forceRedirectUrl={ROUTES.SIGNUP_ORGANIZATION_LIST}
      />
      {/* Clerk draws no card while it loads and once the sign-up is done, so the spinner takes its place. */}
      <AuthFormLoader className={SHOWN_WITHOUT_CLERK_CARD} />
      {IS_CLOUD && (
        <div className={HIDDEN_WITHOUT_CLERK_CARD}>
          <RegionPicker />
        </div>
      )}
    </AuthSplitLayout>
  );
};

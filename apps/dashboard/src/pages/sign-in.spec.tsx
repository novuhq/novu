/**
 * @vitest-environment jsdom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROUTES } from '@/utils/routes';
import { SignInPage } from './sign-in';

const state = vi.hoisted(() => ({
  isSignedIn: false,
  forceRedirectUrl: undefined as string | undefined,
}));

vi.mock('@clerk/react', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: state.isSignedIn }),
  SignIn: ({ forceRedirectUrl }: { forceRedirectUrl?: string }) => {
    state.forceRedirectUrl = forceRedirectUrl;

    return null;
  },
}));
vi.mock('@/context/segment', () => ({ useSegment: () => ({ track: vi.fn() }) }));
vi.mock('@/hooks/use-is-agent-setup-onboarding-enabled', () => ({ useIsAgentSetupOnboardingEnabled: () => true }));
vi.mock('@/components/auth/auth-split-layout', () => ({
  AuthSplitLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/components/auth/auth-side-banner', () => ({ AuthSideBanner: () => null }));
vi.mock('@/components/auth/region-picker', () => ({ RegionPicker: () => null }));
vi.mock('@/components/page-meta', () => ({ PageMeta: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WORKFLOWS_PATH = '/env/default/workflows';
const signInWithRedirectTo = (path: string) =>
  `${ROUTES.SIGN_IN}?redirect_url=${encodeURIComponent(`${window.location.origin}${path}`)}`;

let root: Root;

async function openSignIn(url: string) {
  const router = createMemoryRouter(
    [
      { path: `${ROUTES.SIGN_IN}/*`, element: <SignInPage /> },
      { path: '*', element: null },
    ],
    { initialEntries: [url] }
  );
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<RouterProvider router={router} />));

  return router;
}

describe('SignInPage', () => {
  beforeEach(() => {
    sessionStorage.clear();
    Object.assign(state, { isSignedIn: false, forceRedirectUrl: undefined });
  });

  afterEach(() => act(() => root.unmount()));

  it('sends a signed-in user to their workflows', async () => {
    state.isSignedIn = true;
    const router = await openSignIn(ROUTES.SIGN_IN);

    expect(router.state.location.pathname).toBe(WORKFLOWS_PATH);
  });

  it('leaves the page even when Clerk returns to it while the redirect is on its way', async () => {
    const url = signInWithRedirectTo(ROUTES.SIGN_IN);
    const router = await openSignIn(`${ROUTES.SIGN_IN}/sso-callback`);

    state.isSignedIn = true;
    const navigate = router.navigate.bind(router);
    let clerkReturned = false;
    vi.spyOn(router, 'navigate').mockImplementation(((to: never, options: never) => {
      const result = navigate(to, options);

      if (!clerkReturned) {
        clerkReturned = true;
        void navigate(url);
      }

      return result;
    }) as never);
    await act(async () => root.render(<RouterProvider router={router} key="signed-in" />));

    expect(router.state.location.pathname).toBe(WORKFLOWS_PATH);
  });

  it.each([ROUTES.SIGN_IN, `${ROUTES.SIGN_IN}/sso-callback`, ROUTES.SIGN_UP])(
    'does not let Clerk return to %s after sign-in',
    async (path) => {
      await openSignIn(signInWithRedirectTo(path));

      expect(state.forceRedirectUrl).toBe(ROUTES.ROOT);
    }
  );

  it('lets Clerk follow a redirect to any other page', async () => {
    await openSignIn(signInWithRedirectTo('/env/dev/subscribers'));

    expect(state.forceRedirectUrl).toBeUndefined();
  });
});

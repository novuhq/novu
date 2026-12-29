import { RedirectToSignIn, Show, useAuth } from '@clerk/react';
import { MemberRoleEnum, PermissionsEnum } from '@novu/shared';
import { ReactNode } from 'react';
import { EnvironmentProvider } from '@/context/environment/environment-provider';
import { PermissionProtectedRoute } from './permission-protected-route';

type AccessRequirement = {
  permission?: PermissionsEnum;
  condition?: (has: (params: { permission: PermissionsEnum } | { role: MemberRoleEnum }) => boolean) => boolean;
};

type ProtectedRouteProps = { children: ReactNode } & (
  | { permission?: never; condition?: never; isDrawerRoute?: never; pageTitle?: never }
  | (AccessRequirement & { isDrawerRoute: true; pageTitle?: never })
  /** `pageTitle` is the page's own header title, so a member without access still sees which page they opened. */
  | (AccessRequirement & { isDrawerRoute?: false; pageTitle: string })
);

export const ProtectedRoute = ({ children, permission, condition, isDrawerRoute, pageTitle }: ProtectedRouteProps) => {
  const { isLoaded } = useAuth();

  if (!isLoaded) {
    return null;
  }

  return (
    <>
      <Show when="signed-in">
        <EnvironmentProvider>
          {permission || condition ? (
            <PermissionProtectedRoute
              permission={permission}
              condition={condition}
              isDrawerRoute={isDrawerRoute}
              pageTitle={pageTitle}
            >
              {children}
            </PermissionProtectedRoute>
          ) : (
            children
          )}
        </EnvironmentProvider>
      </Show>
      <Show when="signed-out">
        <RedirectToSignIn redirectUrl={typeof window !== 'undefined' ? window.location.href : undefined} />
      </Show>
    </>
  );
};

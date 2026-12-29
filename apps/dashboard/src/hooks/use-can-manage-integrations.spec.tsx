/**
 * @vitest-environment jsdom
 */
import { EnvironmentTypeEnum, MemberRoleEnum, PermissionsEnum } from '@novu/shared';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { useCanManageIntegrations } from './use-can-manage-integrations';

type Has = (params: { role?: string; permission?: string }) => boolean;

const DEVELOPMENT = { _id: 'dev', type: EnvironmentTypeEnum.DEV };
const PRODUCTION = { _id: 'prod', type: EnvironmentTypeEnum.PROD };
const state = vi.hoisted(() => ({ current: undefined as unknown, has: (() => false) as Has }));

vi.mock('@/context/environment/hooks', () => ({
  useEnvironment: () => ({ currentEnvironment: state.current, environments: [DEVELOPMENT, PRODUCTION] }),
}));
vi.mock('@/hooks/use-has-permission', () => ({ useHasPermission: () => state.has }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function memberWith(role: MemberRoleEnum, permissions: PermissionsEnum[] = [PermissionsEnum.INTEGRATION_WRITE]): Has {
  return (params) => params.role === role || permissions.some((permission) => permission === params.permission);
}

/** Whether the member can manage integrations in Development, in Production, and in the current environment. */
function canManage(has: Has, current = DEVELOPMENT) {
  let answer: ReturnType<typeof useCanManageIntegrations> = () => false;
  Object.assign(state, { has, current });

  function Probe() {
    answer = useCanManageIntegrations();

    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
  act(() => root.unmount());

  return { development: answer('dev'), production: answer('prod'), current: answer() };
}

describe('useCanManageIntegrations', () => {
  it('lets an Author manage them in Development only, whichever environment they work in', () => {
    const author = memberWith(MemberRoleEnum.AUTHOR);

    expect(canManage(author, DEVELOPMENT)).toEqual({ development: true, production: false, current: true });
    expect(canManage(author, PRODUCTION)).toEqual({ development: true, production: false, current: false });
  });

  it.each([MemberRoleEnum.OWNER, MemberRoleEnum.ADMIN])('lets %s manage them everywhere', (role) => {
    expect(canManage(memberWith(role), PRODUCTION)).toEqual({ development: true, production: true, current: true });
  });

  it('still takes the permission', () => {
    expect(canManage(memberWith(MemberRoleEnum.VIEWER, []))).toEqual({
      development: false,
      production: false,
      current: false,
    });
  });

  it('lets every member manage them while roles are off', () => {
    expect(canManage(() => true, PRODUCTION)).toEqual({ development: true, production: true, current: true });
  });
});

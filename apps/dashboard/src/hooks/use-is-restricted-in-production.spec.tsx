/**
 * @vitest-environment jsdom
 */
import { EnvironmentTypeEnum, MemberRoleEnum } from '@novu/shared';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { useIsRestrictedInProduction } from './use-is-restricted-in-production';

const state = vi.hoisted(() => ({
  type: undefined as string | undefined,
  has: (_: { role?: string }): boolean => false,
}));

vi.mock('@/context/environment/hooks', () => ({
  useEnvironment: () => ({ currentEnvironment: state.type && { type: state.type } }),
}));
vi.mock('@/hooks/use-has-permission', () => ({ useHasPermission: () => state.has }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function isRestricted(type: EnvironmentTypeEnum | undefined, has: typeof state.has): boolean | undefined {
  let result: boolean | undefined;
  Object.assign(state, { type, has });

  function Probe() {
    result = useIsRestrictedInProduction();

    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
  act(() => root.unmount());

  return result;
}

const memberWith =
  (role: MemberRoleEnum): typeof state.has =>
  (params) =>
    params.role === role;

describe('useIsRestrictedInProduction', () => {
  it.each([
    [MemberRoleEnum.OWNER, false],
    [MemberRoleEnum.ADMIN, false],
    [MemberRoleEnum.AUTHOR, true],
    [MemberRoleEnum.VIEWER, true],
  ])('in Production, answers %s with %s', (role, expected) => {
    expect(isRestricted(EnvironmentTypeEnum.PROD, memberWith(role))).toBe(expected);
  });

  it('leaves an Author free in Development', () => {
    expect(isRestricted(EnvironmentTypeEnum.DEV, memberWith(MemberRoleEnum.AUTHOR))).toBe(false);
  });

  it('leaves every member free while roles are off', () => {
    expect(isRestricted(EnvironmentTypeEnum.PROD, () => true)).toBe(false);
  });

  it('restricts until the environment and the role are known', () => {
    expect(isRestricted(undefined, () => false)).toBe(true);
  });
});

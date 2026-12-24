/**
 * @vitest-environment jsdom
 */
import { EnvironmentTypeEnum, MemberRoleEnum } from '@novu/shared';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { useCanSetBridgeUrl } from './use-can-set-bridge-url';

const state = vi.hoisted(() => ({
  type: undefined as string | undefined,
  has: (_: { role?: string }): boolean => false,
}));

vi.mock('@/context/environment/hooks', () => ({
  useEnvironment: () => ({ currentEnvironment: state.type && { type: state.type } }),
}));
vi.mock('@/hooks/use-has-permission', () => ({ useHasPermission: () => state.has }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function canSetBridgeUrl(type: EnvironmentTypeEnum | undefined, has: typeof state.has): boolean | undefined {
  let result: boolean | undefined;
  Object.assign(state, { type, has });

  function Probe() {
    result = useCanSetBridgeUrl();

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

describe('useCanSetBridgeUrl', () => {
  it.each([
    [MemberRoleEnum.OWNER, true],
    [MemberRoleEnum.ADMIN, true],
    [MemberRoleEnum.AUTHOR, false],
    [MemberRoleEnum.VIEWER, false],
  ])('in Production, answers %s with %s', (role, expected) => {
    expect(canSetBridgeUrl(EnvironmentTypeEnum.PROD, memberWith(role))).toBe(expected);
  });

  it('lets an Author set one in Development', () => {
    expect(canSetBridgeUrl(EnvironmentTypeEnum.DEV, memberWith(MemberRoleEnum.AUTHOR))).toBe(true);
  });

  it('lets every member set one while roles are off', () => {
    expect(canSetBridgeUrl(EnvironmentTypeEnum.PROD, () => true)).toBe(true);
  });

  it('stays read-only until the environment and the role are known', () => {
    expect(canSetBridgeUrl(undefined, () => false)).toBe(false);
  });
});

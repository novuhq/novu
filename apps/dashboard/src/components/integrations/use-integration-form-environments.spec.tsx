/**
 * @vitest-environment jsdom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { useIntegrationFormEnvironments } from './use-integration-form-environments';

const DEVELOPMENT = { _id: 'dev' };
const PRODUCTION = { _id: 'prod' };
const state = vi.hoisted(() => ({ current: undefined as unknown, manageable: [] as string[] }));

vi.mock('@/context/environment/hooks', () => ({
  useEnvironment: () => ({ currentEnvironment: state.current, environments: [DEVELOPMENT, PRODUCTION] }),
}));
vi.mock('@/hooks/use-can-manage-integrations', () => ({
  useCanManageIntegrations: () => (id: string) => state.manageable.includes(id),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Setup = { mode?: 'create' | 'update'; current?: { _id: string } | null; manageable?: string[]; link?: string };

function environmentsOf({
  mode = 'create',
  current = DEVELOPMENT,
  manageable = ['dev', 'prod'],
  link = '/integrations/connect',
}: Setup) {
  let result: ReturnType<typeof useIntegrationFormEnvironments> | undefined;
  Object.assign(state, { current: current ?? undefined, manageable });

  function Probe() {
    result = useIntegrationFormEnvironments(mode);

    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() =>
    root.render(
      <MemoryRouter initialEntries={[link]}>
        <Probe />
      </MemoryRouter>
    )
  );
  act(() => root.unmount());

  return { ids: result?.environments?.map(({ _id }) => _id), start: result?.defaultEnvironmentId };
}

const LINK_TO_PRODUCTION = '/integrations/connect?environmentId=prod';

describe('useIntegrationFormEnvironments', () => {
  it('starts a new integration in the current environment, or the one a setup link names', () => {
    expect(environmentsOf({})).toEqual({ ids: ['dev', 'prod'], start: 'dev' });
    expect(environmentsOf({ link: LINK_TO_PRODUCTION })).toEqual({ ids: ['dev', 'prod'], start: 'prod' });
  });

  it('leaves out Production for a member who cannot add one there, whatever is open or linked', () => {
    const manageable = ['dev'];

    expect(environmentsOf({ manageable, current: PRODUCTION })).toEqual({ ids: ['dev'], start: 'dev' });
    expect(environmentsOf({ manageable, link: LINK_TO_PRODUCTION })).toEqual({ ids: ['dev'], start: 'dev' });
  });

  it('waits for the current environment instead of starting in another one', () => {
    expect(environmentsOf({ current: null }).start).toBeUndefined();
    expect(environmentsOf({ current: null, link: LINK_TO_PRODUCTION }).start).toBe('prod');
  });

  it('keeps every environment for an integration that exists', () => {
    expect(environmentsOf({ mode: 'update', manageable: ['dev'] }).ids).toEqual(['dev', 'prod']);
  });
});

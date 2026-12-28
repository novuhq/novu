import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPendingCliAuth,
  describeCliSetupProject,
  isCliAuthNewOrganization,
  markCliAuthNewOrganization,
  parseCliSetupSignInFromSearch,
  readPendingCliSetupSignIn,
  resolvePendingCliAuthReturnUrl,
  storePendingCliAuthFromPath,
} from './cli-auth-pending';

const DEVICE_CODE = 'abcdefghijklmnop1234';

function redirectSearch(cliAuthQuery: string): string {
  return `?redirect_url=${encodeURIComponent(`/cli/auth?${cliAuthQuery}`)}`;
}

describe('cli auth pending: agent setup sign-in', () => {
  beforeEach(() => {
    const items = new Map<string, string>();

    vi.stubGlobal('window', { location: { origin: 'https://dashboard.novu.co', search: '', hash: '' } });
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the project name through the sign-up and back to the approval page', () => {
    storePendingCliAuthFromPath('/cli/auth', `?device_code=${DEVICE_CODE}&name=novu-setup&project=acme-app`);

    expect(readPendingCliSetupSignIn()).toMatchObject({ deviceCode: DEVICE_CODE, project: 'acme-app' });
    expect(resolvePendingCliAuthReturnUrl()).toBe(
      `/cli/auth?device_code=${DEVICE_CODE}&name=novu-setup&project=acme-app`
    );
  });

  it('drops a project name that is not a plain name', () => {
    storePendingCliAuthFromPath(
      '/cli/auth',
      `?device_code=${DEVICE_CODE}&name=novu-setup&project=${encodeURIComponent('your bank. Call 555')}`
    );

    expect(readPendingCliSetupSignIn()?.project).toBeNull();
    expect(resolvePendingCliAuthReturnUrl()).toBe(`/cli/auth?device_code=${DEVICE_CODE}&name=novu-setup`);
  });

  it('is not an agent setup sign-in for another CLI', () => {
    storePendingCliAuthFromPath('/cli/auth', `?device_code=${DEVICE_CODE}&name=novu-connect`);

    expect(readPendingCliSetupSignIn()).toBeNull();
    expect(parseCliSetupSignInFromSearch(redirectSearch(`device_code=${DEVICE_CODE}&name=novu-connect`))).toBeNull();
  });

  it('reads the agent setup sign-in a sign-up page returns to', () => {
    const search = redirectSearch(`device_code=${DEVICE_CODE}&name=novu-setup&project=acme-app`);

    expect(parseCliSetupSignInFromSearch(search)).toMatchObject({ deviceCode: DEVICE_CODE, project: 'acme-app' });
    expect(parseCliSetupSignInFromSearch('')).toBeNull();
    expect(parseCliSetupSignInFromSearch('?redirect_url=%2Fworkflows')).toBeNull();
  });

  it('says what the agent does, with or without a project name', () => {
    expect(describeCliSetupProject('acme-app')).toBe('Your coding agent is setting up Novu in acme-app.');
    expect(describeCliSetupProject(null)).toBe('Your coding agent is setting up Novu in your project.');
  });

  it('marks a new organization for one sign-in and one organization only', () => {
    markCliAuthNewOrganization(DEVICE_CODE, 'org_new');

    expect(isCliAuthNewOrganization(DEVICE_CODE, 'org_new')).toBe(true);
    expect(isCliAuthNewOrganization(DEVICE_CODE, 'org_existing')).toBe(false);
    expect(isCliAuthNewOrganization('anotherdevicecode1234', 'org_new')).toBe(false);
  });

  it('forgets the mark once the sign-in is approved', () => {
    markCliAuthNewOrganization(DEVICE_CODE, 'org_new');
    clearPendingCliAuth();

    expect(isCliAuthNewOrganization(DEVICE_CODE, 'org_new')).toBe(false);
  });
});

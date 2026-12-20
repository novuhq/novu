import { describe, expect, it } from 'vitest';
import { describeSavedSession, readOnboardingSession, savedSessionCredentials } from './saved-session';
import type { OnboardingSession } from './setup';

const SESSION: OnboardingSession = {
  secretKey: 'sk_test_secret',
  apiUrl: 'https://api.novu.co',
  environmentId: 'env_dev_123',
  environmentName: 'Development',
};

function configWith(value: unknown) {
  return { getValue: () => value };
}

describe('the saved onboarding session', () => {
  it('reads back what novu init --onboarding saved', () => {
    expect(readOnboardingSession(configWith(JSON.stringify(SESSION)))).toEqual(SESSION);
  });

  it('reads nothing when no session was saved or the saved value is broken', () => {
    expect(readOnboardingSession(configWith(undefined))).toBeUndefined();
    expect(readOnboardingSession(configWith('not json'))).toBeUndefined();
    expect(readOnboardingSession(configWith(JSON.stringify({ apiUrl: 'https://api.novu.co' })))).toBeUndefined();
    expect(readOnboardingSession(configWith(JSON.stringify({ secretKey: 'sk_test_secret' })))).toBeUndefined();
  });

  it('gives its credentials to a command that got no secret key', () => {
    expect(savedSessionCredentials({ secretKey: '' }, SESSION)).toBe(SESSION);
    expect(savedSessionCredentials({}, SESSION)).toBe(SESSION);
  });

  it('gives nothing when the caller supplied a secret key', () => {
    expect(savedSessionCredentials({ secretKey: 'sk_from_flag' }, SESSION)).toBeUndefined();
  });

  it('gives nothing when there is no session', () => {
    expect(savedSessionCredentials({}, undefined)).toBeUndefined();
  });

  it('gives nothing when the caller chose another API, where the saved key does not work', () => {
    expect(savedSessionCredentials({ apiUrl: 'https://eu.api.novu.co' }, SESSION)).toBeUndefined();
  });

  it('still applies when the caller chose the same API, written with a trailing slash', () => {
    expect(savedSessionCredentials({ apiUrl: 'https://api.novu.co/' }, SESSION)).toBe(SESSION);
  });

  it('treats the host without case but keeps the case of the path', () => {
    const session = { ...SESSION, apiUrl: 'https://novu.internal/TeamA' };

    expect(savedSessionCredentials({ apiUrl: 'https://NOVU.internal/TeamA/' }, session)).toBe(session);
    expect(savedSessionCredentials({ apiUrl: 'https://novu.internal/teama' }, session)).toBeUndefined();
  });

  it('describes the environment without the secret key', () => {
    const line = describeSavedSession(SESSION);

    expect(line).toContain('Development (env_dev_123)');
    expect(line).toContain('https://api.novu.co');
    expect(line).not.toContain(SESSION.secretKey);
  });
});

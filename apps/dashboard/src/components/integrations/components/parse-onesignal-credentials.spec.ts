import { CredentialsKeyEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { isLikelyOneSignalCredentialsBlock, parseOneSignalCredentials } from './parse-onesignal-credentials';

const APP_ID = '5eb5a37e-b458-11e3-ac11-000c2940e62c';
const APP_KEY = 'os_v2_app_ab3cdefghijklmnopqrstuvwxyz234567abcdefghij';
const LEGACY_KEY = 'NGEwZmZjZDgtYmQ0Ny00YTZhLWI3MjctMjM1ZDhjMzQ4ZGEy';

describe('isLikelyOneSignalCredentialsBlock', () => {
  it('leaves a bare app id or key to the field it was pasted into', () => {
    expect(isLikelyOneSignalCredentialsBlock(APP_ID)).toBe(false);
    expect(isLikelyOneSignalCredentialsBlock(`  ${APP_KEY}\n`)).toBe(false);
    expect(isLikelyOneSignalCredentialsBlock(LEGACY_KEY)).toBe(false);
  });

  it('recognises an id or key inside an assignment or a multi-line block', () => {
    expect(isLikelyOneSignalCredentialsBlock(`ONESIGNAL_APP_ID=${APP_ID}`)).toBe(true);
    expect(isLikelyOneSignalCredentialsBlock(`${APP_ID}\n${APP_KEY}`)).toBe(true);
  });

  it('recognises a single OneSignal key variable holding a legacy key', () => {
    expect(isLikelyOneSignalCredentialsBlock(`ONESIGNAL_REST_API_KEY=${LEGACY_KEY}`)).toBe(true);
    expect(isLikelyOneSignalCredentialsBlock(`SENDGRID_API_KEY=${LEGACY_KEY}`)).toBe(false);
    expect(isLikelyOneSignalCredentialsBlock(`ONESIGNAL_ORG_API_KEY=${LEGACY_KEY}`)).toBe(false);
  });

  it('ignores blocks without an app id or App API key', () => {
    expect(isLikelyOneSignalCredentialsBlock('FOO=bar\nBAZ=qux')).toBe(false);
  });
});

describe('parseOneSignalCredentials', () => {
  it('reads the app id and App API key from a .env block', () => {
    expect(parseOneSignalCredentials(`ONESIGNAL_APP_ID=${APP_ID}\nONESIGNAL_REST_API_KEY="${APP_KEY}"`)).toEqual({
      [CredentialsKeyEnum.ApplicationId]: APP_ID,
      [CredentialsKeyEnum.ApiKey]: APP_KEY,
    });
  });

  it('reads a legacy REST API key only from a variable that names it', () => {
    const text = [
      `export NEXT_PUBLIC_ONESIGNAL_APP_ID='${APP_ID}'`,
      `ONESIGNAL_REST_API_KEY=${LEGACY_KEY} # prod`,
    ].join('\n');

    expect(parseOneSignalCredentials(text)).toEqual({
      [CredentialsKeyEnum.ApplicationId]: APP_ID,
      [CredentialsKeyEnum.ApiKey]: LEGACY_KEY,
    });
  });

  it('never takes the organization or user auth key as the App API key', () => {
    const text = [
      `ONESIGNAL_APP_ID=${APP_ID}`,
      `ONESIGNAL_ORG_API_KEY=${LEGACY_KEY}`,
      'ONESIGNAL_USER_AUTH_KEY=abc',
    ].join('\n');

    expect(parseOneSignalCredentials(text)).toEqual({ [CredentialsKeyEnum.ApplicationId]: APP_ID });
  });

  it('reads a single legacy key variable', () => {
    expect(parseOneSignalCredentials(`ONESIGNAL_REST_API_KEY=${LEGACY_KEY}`)).toEqual({
      [CredentialsKeyEnum.ApiKey]: LEGACY_KEY,
    });
  });

  it('never takes another provider’s key or app id, even when it comes first', () => {
    const text = [
      'SENDGRID_API_KEY=SG.abcdefghijklmnop',
      'EXPO_PUBLIC_APP_ID=11111111-2222-3333-4444-555555555555',
      `ONESIGNAL_APP_ID=${APP_ID}`,
      `ONESIGNAL_REST_API_KEY=${LEGACY_KEY}`,
    ].join('\n');

    expect(parseOneSignalCredentials(text)).toEqual({
      [CredentialsKeyEnum.ApplicationId]: APP_ID,
      [CredentialsKeyEnum.ApiKey]: LEGACY_KEY,
    });
  });

  it('takes no key from a block whose only key belongs to another provider', () => {
    expect(parseOneSignalCredentials(`ONESIGNAL_APP_ID=${APP_ID}\nSENDGRID_API_KEY=SG.abcdefghijklmnop`)).toEqual({
      [CredentialsKeyEnum.ApplicationId]: APP_ID,
    });
  });

  it('skips commented-out lines', () => {
    const text = [`# ONESIGNAL_APP_ID=${APP_ID}`, `ONESIGNAL_REST_API_KEY=${APP_KEY}`].join('\n');

    expect(parseOneSignalCredentials(text)).toEqual({ [CredentialsKeyEnum.ApiKey]: APP_KEY });
  });

  it('reads unnamed lines, as copied from the Keys & IDs page', () => {
    expect(parseOneSignalCredentials(`App ID: ${APP_ID}\n${APP_KEY}`)).toEqual({
      [CredentialsKeyEnum.ApplicationId]: APP_ID,
      [CredentialsKeyEnum.ApiKey]: APP_KEY,
    });
  });
});

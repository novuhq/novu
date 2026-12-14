import { FeatureFlagsKeysEnum } from '@novu/shared';

const FLAG = FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED;

/**
 * Sets `IS_INTEGRATION_CREDENTIALS_MASK_ENABLED` for the enclosing suite, where the API returns saved secrets masked
 * (on) or decrypted (off). Call it inside a `describe`.
 */
export function withIntegrationCredentialsMaskFlag(enabled: boolean) {
  let previousValue: string | undefined;

  before(() => {
    previousValue = process.env[FLAG];
    process.env[FLAG] = String(enabled);
  });

  after(() => {
    if (previousValue === undefined) {
      delete process.env[FLAG];
    } else {
      process.env[FLAG] = previousValue;
    }
  });
}

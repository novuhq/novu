import { FeatureFlagsKeysEnum } from '@novu/shared';

const MASK_FLAG = FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED;
const STORE_FLAG = FeatureFlagsKeysEnum.IS_INTEGRATION_STORE_V_2_ENABLED;

/**
 * Sets `IS_INTEGRATION_CREDENTIALS_MASK_ENABLED` for the enclosing suite, where the API returns saved secrets masked
 * (on) or decrypted (off). `IS_INTEGRATION_STORE_V_2_ENABLED` is set to the opposite, so a suite fails if the API
 * goes back to reading the dashboard's flag. Call it inside a `describe`.
 */
export function withIntegrationCredentialsMaskFlag(enabled: boolean) {
  const previousValues: Record<string, string | undefined> = {};

  before(() => {
    previousValues[MASK_FLAG] = process.env[MASK_FLAG];
    previousValues[STORE_FLAG] = process.env[STORE_FLAG];
    process.env[MASK_FLAG] = String(enabled);
    process.env[STORE_FLAG] = String(!enabled);
  });

  after(() => {
    for (const [flag, previousValue] of Object.entries(previousValues)) {
      if (previousValue === undefined) {
        delete process.env[flag];
      } else {
        process.env[flag] = previousValue;
      }
    }
  });
}

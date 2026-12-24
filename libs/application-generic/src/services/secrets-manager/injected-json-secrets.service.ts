import { env } from '../../config/env';
import { parseSecretBundle } from './secret-bundle';
import type { ISecretsManagerService } from './types';

export const INJECTED_SECRETS_VARIABLE = 'NOVU_SECRETS_JSON';

/**
 * What this process has done with the injected variable. Kept at module scope
 * because the variable is deleted once read, so the environment alone cannot
 * tell "never injected" from "already consumed".
 */
let bundleState: 'unread' | 'loaded' | 'failed' = 'unread';

/** True once this process has read (and deleted) the injected variable. */
export function hasConsumedInjectedSecrets(): boolean {
  return bundleState !== 'unread';
}

/**
 * Loads the whole secret bundle from one environment variable that the
 * container platform fills in before the process starts (on ECS: the task
 * definition `secrets` field, resolved by the execution role). The running
 * process makes no call to a secret store.
 *
 * The raw variable is deleted as soon as it is read, so the bundle is not left
 * in `process.env` for child processes or environment dumps, on the failure
 * path too. An empty or malformed value is fatal: there is no fallback to
 * another provider.
 */
export class InjectedJsonSecretsService implements ISecretsManagerService {
  public async loadSecrets(): Promise<Record<string, string>> {
    const raw = env.NOVU_SECRETS_JSON;
    // biome-ignore lint/plugin: env is read-only, so the raw variable is deleted from process.env
    delete process.env[INJECTED_SECRETS_VARIABLE];

    if (raw === undefined) {
      if (bundleState === 'loaded') {
        // A repeated hydrate in the same process: the keys are already in `process.env`.
        return {};
      }

      throw new Error(
        bundleState === 'failed'
          ? `${INJECTED_SECRETS_VARIABLE} was already read by a load that failed in this process.`
          : `${INJECTED_SECRETS_VARIABLE} is not set.`
      );
    }

    bundleState = 'failed';

    if (raw === '') {
      throw new Error(`${INJECTED_SECRETS_VARIABLE} is set but empty.`);
    }

    const secrets = parseSecretBundle(raw, INJECTED_SECRETS_VARIABLE);

    // The bundle must not put the raw variable back.
    delete secrets[INJECTED_SECRETS_VARIABLE];

    bundleState = 'loaded';

    return secrets;
  }
}

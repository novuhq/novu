import { reportFatalErrorAndExit } from '../../tracing/fatal-exit';
import { AwsSecretsManagerService } from './aws-secrets-manager.service';
import {
  hasConsumedInjectedSecrets,
  INJECTED_SECRETS_VARIABLE,
  InjectedJsonSecretsService,
} from './injected-json-secrets.service';
import { ProcessEnvSecretsService } from './process-env.service';
import type { ISecretsManagerService } from './types';

const LOG_CONTEXT = 'SecretsManagerService';

export function parseBooleanString(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  const normalized = value.toLowerCase().trim();

  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

export class SecretsManagerService {
  public service: ISecretsManagerService;

  constructor() {
    this.service = SecretsManagerService.resolveProvider();
  }

  /**
   * Picks the secret provider from the environment. There are three cases, in
   * this order:
   *   - `NOVU_SECRETS_JSON` set -> the platform injected the whole secret bundle
   *     as one variable, so it is parsed in-process and no remote store is
   *     called. It wins over `SECRET_NAME` and does not depend on
   *     `NOVU_ENTERPRISE`. The variable is deleted once read, so a later
   *     hydrate in the same process resolves to the same provider, which then
   *     has nothing left to load, instead of falling through to a remote fetch.
   *   - `SECRET_NAME` set (enterprise, cloud and self-hosted alike) -> the
   *     operator wants a remote secret store, so we use it and require
   *     `NOVU_REGION`. A missing region is a misconfiguration and throws rather
   *     than silently falling back to `process.env`.
   *   - neither -> boot from `process.env` (committed `.env` defaults /
   *     task-definition vars).
   */
  private static resolveProvider(): ISecretsManagerService {
    if (process.env[INJECTED_SECRETS_VARIABLE] !== undefined || hasConsumedInjectedSecrets()) {
      return new InjectedJsonSecretsService();
    }

    const isEnterprise = parseBooleanString(process.env.NOVU_ENTERPRISE);
    const secretName = process.env.SECRET_NAME;
    const region = process.env.NOVU_REGION;

    if (!isEnterprise || !secretName) {
      return new ProcessEnvSecretsService();
    }

    if (!region) {
      throw new Error(
        'SECRET_NAME is set but NOVU_REGION is missing. Set NOVU_REGION to load secrets from AWS Secrets Manager, or unset SECRET_NAME to boot from process.env.'
      );
    }

    return new AwsSecretsManagerService(secretName, region);
  }

  /** Human-readable deployment mode for boot logs. */
  private static resolveDeploymentMode(): string {
    const isEnterprise = parseBooleanString(process.env.NOVU_ENTERPRISE);

    if (!isEnterprise) {
      return 'community';
    }

    const isSelfHosted = parseBooleanString(process.env.IS_SELF_HOSTED);

    return isSelfHosted ? 'enterprise self-hosted' : 'enterprise cloud';
  }

  /**
   * Loads secrets from the configured provider and merges them into
   * `process.env` in-memory. Existing values are preserved, so container-provided
   * vars always win over the fetched secret.
   *
   * Runs before NestJS boots (and therefore before the Pino logger exists), so it
   * logs via `console` to keep `@nestjs/common` out of the pre-instrument import graph.
   */
  public async hydrateProcessEnv(): Promise<void> {
    const providerName = this.service.constructor.name;
    const deploymentMode = SecretsManagerService.resolveDeploymentMode();

    console.log(`[${LOG_CONTEXT}] Booting up ${deploymentMode} version (secrets provider: ${providerName}).`);

    try {
      const secrets = await this.service.loadSecrets();
      const keys = Object.keys(secrets);

      for (const key of keys) {
        if (process.env[key] === undefined) {
          process.env[key] = secrets[key];
        }
      }

      if (keys.length > 0) {
        console.log(`[${LOG_CONTEXT}] Hydrated process.env with ${keys.length} secret(s) via ${providerName}.`);
      }
    } catch (error) {
      console.error(`[${LOG_CONTEXT}] Failed to hydrate secrets via ${providerName}.`, error);
      throw error;
    }
  }
}

/** Convenience entrypoint for pre-boot hydration. */
export async function hydrateProcessEnvFromSecrets(): Promise<void> {
  await new SecretsManagerService().hydrateProcessEnv();
}

/**
 * Shared entrypoint wrapper for every app: hydrate secrets, then start the app,
 * failing closed on error: the error is reported to New Relic, then the process exits with 1.
 *
 * `start` is a thunk so its dynamic `import('./bootstrap')` resolves relative to
 * the calling `main.ts` and no app module is evaluated before `process.env` is hydrated.
 */
export async function runWithHydratedSecrets(start: () => Promise<unknown>): Promise<void> {
  try {
    await hydrateProcessEnvFromSecrets();
    await start();
  } catch (error) {
    await reportFatalErrorAndExit('Failed to bootstrap application', error);
  }
}

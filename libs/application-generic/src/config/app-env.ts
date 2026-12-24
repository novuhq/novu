import type { ValidatorSpec } from 'envalid';
import { defineEnv, type Env, type EnvSchema, type EnvService } from './env';
import { envSchema } from './env.schema';
import { buildBootValidators } from './env-validation';

function warnDeprecatedEnv(schema: EnvSchema): void {
  for (const [name, definition] of Object.entries(schema)) {
    if (definition.deprecated && process.env[name]) {
      console.warn(`[Env] ${name} is deprecated and still set. ${definition.deprecated}`);
    }
  }
}

/**
 * Builds an app's `env` from the shared schema plus the variables only that app reads.
 * Redeclaring a shared key does not compile.
 *
 * - `bootValidators`: the envalid checks for the app's declared variables, for its `validateEnv`.
 * - `warnDeprecatedEnv`: call once at boot. Logs the name of each deprecated variable that is still set,
 *   never its value.
 *
 * `env` is typed as two `Env`s because `Env<typeof envSchema & S>` collapses to `never` for apps
 * compiled with strictNullChecks.
 */
export function createAppEnv<S extends EnvSchema & { readonly [K in keyof typeof envSchema]?: never }>(
  service: EnvService,
  appSchema: S
): {
  env: Env<typeof envSchema> & Env<S>;
  bootValidators: () => Record<string, ValidatorSpec<unknown>>;
  warnDeprecatedEnv: () => void;
} {
  const schema: EnvSchema = { ...envSchema, ...appSchema };

  return {
    env: defineEnv(schema) as Env<typeof envSchema> & Env<S>,
    bootValidators: () => buildBootValidators(service, schema),
    warnDeprecatedEnv: () => warnDeprecatedEnv(schema),
  };
}

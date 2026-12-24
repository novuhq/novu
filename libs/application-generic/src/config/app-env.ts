import { bool, port, str, url, type ValidatorSpec } from 'envalid';
import { createEnv, type EnvSchema, type EnvService } from './env';
import { envSchema } from './env.schema';
import { requiresStandaloneRedis } from './queue-backend';

const VALIDATORS = { string: str(), boolean: bool(), port: port(), url: url() };
const CONDITIONS = { 'standalone-redis': requiresStandaloneRedis };

/** One app's variables: the shared ones plus its own. */
export function createAppEnv<S extends EnvSchema>(service: EnvService, appSchema: S) {
  const schema = { ...envSchema, ...appSchema };
  const definitions = Object.entries<EnvSchema[string]>(schema);

  return {
    env: createEnv(schema),

    /** The envalid checks for `validateEnv`, built from the `boot` rules. */
    bootValidators() {
      const validators: Record<string, ValidatorSpec<unknown>> = {};

      for (const [name, { boot, format, type = 'string' }] of definitions) {
        const rule = boot?.[service];

        if (rule && (typeof rule === 'string' || CONDITIONS[rule.when]())) {
          const validator = VALIDATORS[format ?? type];
          validators[name] = rule === 'checked' ? { ...validator, default: undefined } : validator;
        }
      }

      return validators;
    },

    warnDeprecatedEnv() {
      for (const [name, { replaces }] of definitions) {
        if (replaces && process.env[replaces]) {
          console.warn(`[Env] ${replaces} is deprecated. Use ${name} instead.`);
        }
      }
    },
  };
}

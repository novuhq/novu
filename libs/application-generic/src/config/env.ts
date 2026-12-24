import { envSchema } from './env.schema';

/** The services that check declared variables at boot. Add a service here when its `config/env.ts` is created. */
export type EnvService = 'api' | 'ws';

/** When a boot rule applies. `ENV_CONDITIONS` in `env-validation.ts` decides each one. */
export type EnvCondition = 'standalone-redis';

/** What boot checks a set value against. Without it, booleans are checked and strings accept any value. */
export type EnvFormat = 'port' | 'url';

/**
 * How one service checks a variable at boot:
 * - 'checked': a set value must match the format.
 * - 'required': the variable must also be set.
 * - An object: the same, but only while the condition applies. Otherwise boot ignores the variable.
 */
export type EnvBootRule = 'checked' | 'required' | { when: EnvCondition; required?: boolean };

interface EnvVarBase {
  /** What the variable controls. */
  description: string;
  format?: EnvFormat;
  /** The services that check the variable at boot, and how. A service that isn't listed ignores it. */
  boot?: Partial<Record<EnvService, EnvBootRule>>;
  /**
   * Migration hint, e.g. 'Use NEW_VAR instead.'. The entry gets no `env.X`, so new code can't read it,
   * and boot logs a warning while the variable is still set. Give the replacement `replaces`.
   */
  deprecated?: string;
  /**
   * Deprecated name of this variable, so deployments that still set only the old name keep working:
   * while this one is unset or empty, `env.X` reads the old one. A boolean reads `true` when either name
   * is 'true', because committed env files can set the new name to 'false' under a deployment's old one.
   */
  replaces?: string;
}

/**
 * - string (default): returned as-is, like `process.env`. With a `default`, unset and empty read as the default.
 * - boolean: `true` only for 'true', `false` only for 'false', anything else reads as the default (or false).
 */
export type EnvVarDefinition =
  | (EnvVarBase & { type?: 'string'; default?: string })
  | (EnvVarBase & { type: 'boolean'; default?: boolean });

export type EnvSchema = Readonly<Record<string, EnvVarDefinition>>;

type EnvValue<T extends EnvVarDefinition> = T extends { type: 'boolean' }
  ? boolean
  : T extends { default: string }
    ? string
    : string | undefined;

/** One property per declared variable, except the deprecated ones. */
export type Env<S extends EnvSchema> = {
  readonly [K in keyof S as S[K] extends { deprecated: string } ? never : K]: EnvValue<S[K]>;
};

function readRawEnvVar(name: string, definition: EnvVarDefinition): string | undefined {
  const raw = process.env[name];
  const fallsBack = definition.type === 'boolean' ? raw !== 'true' : !raw;

  return (definition.replaces && fallsBack && process.env[definition.replaces]) || raw;
}

function readEnvVar(name: string, definition: EnvVarDefinition): string | boolean | undefined {
  const raw = readRawEnvVar(name, definition);

  if (definition.type === 'boolean') {
    return raw === 'true' || raw === 'false' ? raw === 'true' : (definition.default ?? false);
  }

  return raw || (definition.default ?? raw);
}

/** One getter per variable. Callers type the result with `Env`. */
export function defineEnv(schema: EnvSchema): object {
  const properties: PropertyDescriptorMap = {};

  for (const [name, definition] of Object.entries(schema)) {
    if (!definition.deprecated) {
      properties[name] = { enumerable: true, get: () => readEnvVar(name, definition) };
    }
  }

  return Object.defineProperties({}, properties);
}

/**
 * Builds a typed, read-only view of `schema`. Every read parses the current `process.env` value, so
 * secrets hydrated at boot and values set by tests are always picked up.
 */
export function createEnv<S extends EnvSchema>(schema: S): Env<S> {
  return defineEnv(schema) as Env<S>;
}

/** Typed access to the shared variables in `env.schema.ts`. Apps read through their own `config/env.ts`. */
export const env: Env<typeof envSchema> = createEnv(envSchema);

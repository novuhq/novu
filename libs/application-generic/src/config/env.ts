import { envSchema } from './env.schema';

export type EnvService = 'api' | 'ws';

export interface EnvVarDefinition {
  description: string;
  type?: 'string' | 'boolean';
  default?: string;
  format?: 'port' | 'url';
  /** Which services check it at boot: 'required' must be set, 'checked' must be valid when set. */
  boot?: Partial<Record<EnvService, 'checked' | 'required' | { when: 'standalone-redis'; required: true }>>;
  /** The deprecated name this one replaces. Deployments that still set it keep working. */
  replaces?: string;
  /** What to use instead. Boot logs a warning while the variable is set, and our code can't read it: no `env.X`. */
  deprecated?: string;
}

export type EnvSchema = Record<string, EnvVarDefinition>;

export type Env<S extends EnvSchema> = {
  readonly [K in keyof S as S[K] extends { deprecated: string } ? never : K]: S[K] extends { type: 'boolean' }
    ? boolean
    : S[K] extends { default: string }
      ? string
      : string | undefined;
};

function readEnvVar(name: string, { type, default: fallback, replaces }: EnvVarDefinition) {
  const value = process.env[name];
  const oldValue = replaces && process.env[replaces];

  // Either name turns a flag on, because committed env files set the new name to 'false'.
  return type === 'boolean' ? value === 'true' || oldValue === 'true' : value || oldValue || fallback;
}

/** Every `env.X` reads the current `process.env` value. */
export function createEnv<S extends EnvSchema>(schema: S): Env<S> {
  const env = {};

  for (const [name, definition] of Object.entries(schema)) {
    if (!definition.deprecated) {
      Object.defineProperty(env, name, { get: () => readEnvVar(name, definition) });
    }
  }

  return env as Env<S>;
}

export const env = createEnv(envSchema);

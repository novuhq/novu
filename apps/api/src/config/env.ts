import { createAppEnv, type EnvVarDefinition } from '@novu/application-generic';

/** Variables only the api reads. The shared ones are in libs/application-generic/src/config/env.schema.ts. */
export const appEnvSchema = {
  TELEGRAM_API_BASE_URL: {
    default: 'https://api.telegram.org',
    description: 'Telegram Bot API URL. Tests point it at a stub.',
  },
} satisfies Record<string, EnvVarDefinition>;

export const { env, bootValidators, warnDeprecatedEnv } = createAppEnv('api', appEnvSchema);

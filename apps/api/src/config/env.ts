import { createAppEnv, type EnvVarDefinition } from '@novu/application-generic';

/** Variables only the api reads. The shared ones are in libs/application-generic/src/config/env.schema.ts. */
export const appEnvSchema = {
  /** @deprecated Use API_WEBHOOK_URL. */
  AGENT_API_HOSTNAME: {
    deprecated: 'Use API_WEBHOOK_URL instead.',
    description: 'Old name of API_WEBHOOK_URL.',
  },
  API_WEBHOOK_URL: {
    replaces: 'AGENT_API_HOSTNAME',
    description:
      'Public address chat platforms and other third parties call back to, for webhooks and OAuth callbacks, when it differs from API_ROOT_URL. Usually a tunnel in local development. Read it with buildAgentApiRootUrl, which falls back to API_ROOT_URL.',
  },
  TELEGRAM_API_BASE_URL: {
    default: 'https://api.telegram.org',
    description: 'Telegram Bot API URL. Tests point it at a stub.',
  },
} satisfies Record<string, EnvVarDefinition>;

export const { env, bootValidators, warnDeprecatedEnv } = createAppEnv('api', appEnvSchema);

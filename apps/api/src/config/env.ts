import { createAppEnv } from '@novu/application-generic';

export const { env, bootValidators, warnDeprecatedEnv } = createAppEnv('api', {
  /** @deprecated */
  AGENT_API_HOSTNAME: {
    deprecated: 'Use API_WEBHOOK_URL instead.',
    description: 'Old name of API_WEBHOOK_URL. Self-hosted deployments may still set it.',
  },
  API_WEBHOOK_URL: {
    replaces: 'AGENT_API_HOSTNAME',
    description: 'Public address for webhooks and OAuth callbacks when it differs from API_ROOT_URL, such as a tunnel.',
  },
  TELEGRAM_API_BASE_URL: {
    default: 'https://api.telegram.org',
    description: 'Telegram Bot API URL.',
  },
});

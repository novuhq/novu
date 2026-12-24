import { createAppEnv, type EnvVarDefinition } from '@novu/application-generic';

/**
 * Variables only inbound-mail uses, added to the shared ones in libs/application-generic/src/config/env.schema.ts.
 * Together the two files list every variable inbound-mail uses, and apps/inbound-mail/ENVIRONMENT.md is generated from them.
 * Read both with `env.X` from this file; entries with `readBy` are read by those dependencies instead and have
 * no `env.X`. Their `boot` rules for `inbound-mail` decide what `validateEnv` checks.
 */
export const appEnvSchema = {
  HOST: {
    default: '0.0.0.0',
    description: 'Interface the SMTP server binds to.',
  },
  INBOUND_ATTACHMENT_URL_TTL_SECONDS: {
    type: 'number',
    boot: { 'inbound-mail': 'checked' },
    description:
      'Lifetime of presigned inbound attachment URLs, capped at the S3 maximum. Unset uses the built-in TTL.',
  },
  INBOUND_FAIL_ON_ATTACHMENT_UPLOAD_ERROR: {
    type: 'boolean',
    boot: { 'inbound-mail': 'checked' },
    description:
      'Answers SMTP 451 when an attachment fails to upload to S3, so the sender retries, instead of embedding it inline.',
  },
  INBOUND_MAIL_CONTEXT_PATH: {
    readBy: ['@novu/shared'],
    description: 'Route prefix of inbound-mail, after GLOBAL_CONTEXT_PATH. Read by getContextPath.',
  },
  INBOUND_MAIL_MAX_CLIENTS: {
    type: 'number',
    boot: { 'inbound-mail': 'checked' },
    description: 'Most concurrent SMTP connections. Unset is unlimited.',
  },
  INBOUND_MAIL_MAX_MESSAGE_SIZE_BYTES: {
    type: 'number',
    default: 30 * 1024 * 1024,
    boot: { 'inbound-mail': 'checked' },
    description: 'Largest SMTP message accepted, in bytes. Larger ones get a permanent 552.',
  },
  PATH: {
    description: 'System PATH. Only logged, to debug a missing Python binary for DKIM and SPF checks.',
  },

  // Legacy mailin options, passed through as strings.
  debug: { description: 'mailin debug option.' },
  disableDkim: { description: 'mailin option that turns DKIM checks off.' },
  disableSpamScore: { description: 'mailin option that turns spam scoring off.' },
  disableSpf: { description: 'mailin option that turns SPF checks off.' },
  enableDnsValidation: { description: 'mailin option. DNS validation of senders is off unless this is set.' },
  profile: { description: 'mailin profile option.' },
  smtpOptions: { description: 'mailin SMTP server options.' },
  verbose: { description: 'mailin verbose option.' },
} satisfies Record<string, EnvVarDefinition>;

export const { env, validateEnv, warnDeprecatedEnv } = createAppEnv(appEnvSchema, { service: 'inbound-mail' });

// Source is taken from the un-maintained https://github.com/Flolagale/mailin and refactored

// Deep-path import (not the package barrel) so hydrating secrets doesn't evaluate
// @novu/application-generic before config/env.config and OTEL instrumentation run.
import { runWithHydratedSecrets } from '@novu/application-generic/build/main/services/secrets-manager';

const LOG_CONTEXT = 'Main';

void runWithHydratedSecrets(async () => {
  await import('./config/env.config');
  await import('./instrument');

  // After env.config so the dotenv files are loaded, and before the server so a
  // queue backend that cannot be reached fails the boot instead of surfacing as
  // rejected SMTP transactions.
  const { env, validateEnv, warnDeprecatedEnv } = await import('./config/env');
  const { JobTopicNameEnum } = await import('@novu/shared');

  /*
   * Payload offload is mandatory rather than optional here: a single inbound
   * attachment can reach 5 MB against the 1 MiB SQS message ceiling, so without
   * a bucket the mail would be accepted over SMTP and then fail to enqueue.
   */
  validateEnv({ topics: [JobTopicNameEnum.INBOUND_PARSE_MAIL], requiresPayloadOffload: true });
  warnDeprecatedEnv();

  const { default: mailin } = await import('./server/index');
  const { default: logger } = await import('./server/logger');

  mailin.start(
    {
      port: env.PORT || 25,
      host: env.HOST,
      disableDkim: env.disableDkim,
      disableSpf: env.disableSpf,
      disableSpamScore: env.disableSpamScore,
      verbose: env.verbose,
      debug: env.debug,
      profile: env.profile,
      disableDNSValidation: !env.enableDnsValidation,
      smtpOptions: env.smtpOptions,
      maxMessageSizeBytes: env.INBOUND_MAIL_MAX_MESSAGE_SIZE_BYTES,
      maxClients: env.INBOUND_MAIL_MAX_CLIENTS,
    },
    (err) => {
      if (err) {
        logger.error({ err, context: LOG_CONTEXT }, 'Failed to start mailin');
        process.exit(1);
      }

      if (mailin.configuration.disableDkim) logger.info({ context: LOG_CONTEXT }, 'Dkim checking is disabled');
      if (mailin.configuration.disableSpf) logger.info({ context: LOG_CONTEXT }, 'Spf checking is disabled');
      if (mailin.configuration.disableSpamScore)
        logger.info({ context: LOG_CONTEXT }, 'Spam score computation is disabled');
    }
  );
});

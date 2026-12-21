import {
  type LoggedValue,
  maskLogArguments,
  redactSensitiveFields,
} from '@novu/application-generic/build/main/logging/masking';
import pino from 'pino';

/*
 * Customer data stays off every line, as in the API and the worker: logged objects and errors are redacted, and email
 * addresses and phone numbers in messages are masked. Errors are left to their serializer, which gets the raw error.
 */
const logger = pino<'verbose'>({
  level: process.env.LOG_LEVEL ?? 'info',
  customLevels: { verbose: 25 },
  base: { service: '@novu/inbound-mail' },
  formatters: {
    log: ({ err, ...object }) => {
      const redacted = redactSensitiveFields(object);

      return { ...(typeof redacted === 'object' ? redacted : {}), err };
    },
  },
  serializers: { err: (error: LoggedValue) => redactSensitiveFields(error) },
  hooks: {
    logMethod(args, method) {
      method.apply(this, maskLogArguments(args) as Parameters<typeof method>);
    },
  },
});

export default logger;

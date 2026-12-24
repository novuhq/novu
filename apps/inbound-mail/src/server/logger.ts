import { REDACTING_PINO_OPTIONS } from '@novu/application-generic/build/main/logging/redacting-pino-options';
import pino from 'pino';
import { env } from '../config/env';

const logger = pino<'verbose'>({
  level: env.LOG_LEVEL,
  customLevels: { verbose: 25 },
  base: { service: '@novu/inbound-mail' },
  // Customer data stays off every line, as in the API and the worker.
  ...REDACTING_PINO_OPTIONS,
});

export default logger;

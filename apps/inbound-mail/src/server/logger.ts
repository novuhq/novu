import { REDACTING_PINO_OPTIONS } from '@novu/application-generic/build/main/logging/redacting-pino-options';
import pino from 'pino';

const logger = pino<'verbose'>({
  level: process.env.LOG_LEVEL ?? 'info',
  customLevels: { verbose: 25 },
  base: { service: '@novu/inbound-mail' },
  // Customer data stays off every line, as in the API and the worker.
  ...REDACTING_PINO_OPTIONS,
});

export default logger;

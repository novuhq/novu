import { NestInterceptor, RequestMethod } from '@nestjs/common';
import { getLoggerToken, Logger, LoggerErrorInterceptor, LoggerModule, Params, PinoLogger } from 'nestjs-pino';
import { Store, storage } from 'nestjs-pino/storage';
import { type Options as PinoHttpOptions, pinoHttp } from 'pino-http';
import type { LoggedValue } from './masking';
import { REDACTING_PINO_OPTIONS, redactLoggedObject } from './redacting-pino-options';

export * from './LogDecorator';
export {
  CREDENTIAL_PATH,
  CREDENTIAL_PATH_REPLACEMENT,
  getUrlOrigin,
  maskPersonalText,
  maskRequestUrl,
  redactSensitiveFields,
} from './masking';
export { getLoggerToken, Logger, LoggerModule, PinoLogger, storage, Store };

export function getErrorInterceptor(): NestInterceptor {
  return new LoggerErrorInterceptor();
}

const loggingLevelSet = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
  none: 70,
};
const loggingLevelArr = Object.keys(loggingLevelSet);

export function getLogLevel() {
  let logLevel = null;

  if (process.env.LOGGING_LEVEL || process.env.LOG_LEVEL) {
    logLevel = process.env.LOGGING_LEVEL || process.env.LOG_LEVEL;
  } else {
    console.log(`Environment variable LOG_LEVEL is not set. Falling back to info level.`);
    logLevel = 'info';
  }

  if (!loggingLevelArr.includes(logLevel)) {
    console.log(`${logLevel}is not a valid log level of ${loggingLevelArr}. Falling back to info level.`);

    return 'info';
  }

  return logLevel;
}

type RootLogger = ReturnType<typeof pinoHttp>['logger'];
type LoggedRecord = Record<string, LoggedValue>;
type ChildOptions = Parameters<RootLogger['child']>[1];
/** Pino's `child`, called on the logger the child is made from. */
type CreateChild = (this: RootLogger, bindings: LoggedRecord, options?: ChildOptions) => RootLogger;

/**
 * Redacts the fields bound to the logger and to every logger made from it: `child`, nestjs-pino's `assign`, and the
 * request and `customProps` pino-http binds. Pino runs no formatter on a child's bindings unless the child is given
 * one (`resetChildingsFormatter` in pino's `lib/proto.js`), but makes each child with `Object.create(parent)`, so
 * every descendant calls the two methods set here.
 */
function redactBindings(logger: RootLogger): RootLogger {
  const child: CreateChild = logger.child<never>;
  const { setBindings } = logger;

  return Object.assign(logger, {
    child(this: RootLogger, bindings: LoggedRecord, options?: ChildOptions) {
      return child.call(this, redactLoggedObject(bindings), options);
    },
    setBindings(this: RootLogger, bindings: LoggedRecord) {
      setBindings.call(this, redactLoggedObject(bindings));
    },
  });
}

/**
 * The root logger of each service in this process. Building one starts pino-pretty's worker thread when it runs
 * locally, and tests call `createNestLoggingModuleOptions` once per test.
 */
const rootLoggers = new Map<string, RootLogger>();

type LoggingConfig = {
  transport?: { target: string };
  platform: string;
  tenant: string;
  level: string;
  levels: Record<string, number>;
};

function createRootLogger(
  settings: { serviceName: string; version: string; destination?: PinoHttpOptions['stream'] },
  configSet: LoggingConfig
): RootLogger {
  // pino-http builds the root logger, since this library depends on pino only through it and nestjs-pino.
  const { logger } = pinoHttp(
    {
      useOnlyCustomLevels: true,
      customLevels: configSet.levels,
      level: configSet.level,
      // Customer data stays off every line: what's logged, its message, and the request, response and error pino
      // serializes. Bound fields are redacted by `redactBindings`.
      ...REDACTING_PINO_OPTIONS,
      // The serializers above take the raw request, response and error, not pino's own serialization of them.
      wrapSerializers: false,
      base: {
        pid: process.pid,
        serviceName: settings.serviceName,
        serviceVersion: settings.version,
        platform: configSet.platform,
        tenant: configSet.tenant,
      },
      transport: settings.destination ? undefined : configSet.transport,
    },
    settings.destination
  );

  return redactBindings(logger);
}

export function createNestLoggingModuleOptions(settings: {
  serviceName: string;
  version: string;
  silent?: boolean;
  // Extra fields bound to every log line written while handling an HTTP request.
  customProps?: PinoHttpOptions['customProps'];
  // Where lines go instead of stdout, for tests.
  destination?: PinoHttpOptions['stream'];
}): Params {
  const configSet = {
    transport: ['local', 'test', 'debug'].includes(process.env.NODE_ENV) ? { target: 'pino-pretty' } : undefined,
    platform: process.env.HOSTING_PLATFORM ?? 'Docker',
    tenant: process.env.TENANT ?? 'OS',
    level: getLogLevel(),
    levels: loggingLevelSet,
  };

  if (!settings.silent) {
    console.log('Logging Configuration:', {
      level: configSet.level,
      environment: process.env.NODE_ENV,
      transport: !configSet.transport ? 'None' : 'pino-pretty',
      platform: configSet.platform,
      tenant: configSet.tenant,
      levels: JSON.stringify(configSet.levels),
    });
  }

  const rootKey = `${settings.serviceName}@${settings.version}`;
  let logger = settings.destination ? undefined : rootLoggers.get(rootKey);
  if (!logger) {
    logger = createRootLogger(settings, configSet);
    if (!settings.destination) {
      rootLoggers.set(rootKey, logger);
    }
  }

  return {
    exclude: [
      { path: '*/health-check', method: RequestMethod.GET },
      { path: '/v1/internal/subscriber-online-state', method: RequestMethod.POST },
    ],
    assignResponse: true,
    pinoHttp: {
      // One root for lines written inside a request and outside one, which nestjs-pino would otherwise build twice.
      logger,
      // The root has its serializers: wrapping would put pino-http's defaults back.
      wrapSerializers: false,
      autoLogging: false,
      customProps: settings.customProps,
    },
  };
}

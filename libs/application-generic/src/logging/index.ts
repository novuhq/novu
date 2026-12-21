import { NestInterceptor, RequestMethod } from '@nestjs/common';
import { getLoggerToken, Logger, LoggerErrorInterceptor, LoggerModule, Params, PinoLogger } from 'nestjs-pino';
import { Store, storage } from 'nestjs-pino/storage';
import { type Options as PinoHttpOptions, pinoHttp } from 'pino-http';
import { type LoggedValue, maskLogArguments, maskRequestUrl, redactSensitiveFields } from './masking';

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

/** Keys pino serializes. The log formatter leaves them to their serializers. */
const SERIALIZED_KEYS = ['req', 'res', 'err'];

/**
 * A logged object or a logger's bindings without customer data. Pino runs this before its serializers, so the
 * serialized keys are left to them: a raw request or error isn't what ends up on the line.
 */
function redactLoggedObject(object: LoggedRecord): LoggedRecord {
  const rest: LoggedRecord = {};
  const serialized: LoggedRecord = {};
  for (const [key, value] of Object.entries(object)) {
    (SERIALIZED_KEYS.includes(key) ? serialized : rest)[key] = value;
  }

  const redacted = redactSensitiveFields(rest);

  // Fields that couldn't be checked, such as a getter that throws, are left off the line.
  return typeof redacted === 'object' ? { ...redacted, ...serialized } : serialized;
}

/**
 * What a request adds to every line logged while handling it: enough to tell requests apart. The query, the params and
 * the headers stay out. The API's access line writes the query values the API defines, once per request.
 */
function serializeRequest(request: LoggedRecord): LoggedRecord {
  const url = typeof request.originalUrl === 'string' ? request.originalUrl : request.url;

  return {
    id: typeof request.id === 'string' || typeof request.id === 'number' ? request.id : undefined,
    method: request.method,
    url: typeof url === 'string' ? maskRequestUrl(url) : undefined,
  };
}

/** The response's status. Its headers stay out: they set cookies. */
function serializeResponse(response: LoggedRecord): LoggedRecord {
  return { statusCode: response.statusCode };
}

/** pino-http runs pino's error serializer first, which keeps the error it was given on `raw`. */
function serializeError(error: LoggedValue): LoggedValue {
  const raw = (error as { raw?: LoggedValue } | null | undefined)?.raw;

  return redactSensitiveFields(raw instanceof Error ? raw : error);
}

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

  // pino-http builds the root logger, since this library depends on pino only through it and nestjs-pino.
  const { logger } = pinoHttp(
    {
      useOnlyCustomLevels: true,
      customLevels: configSet.levels,
      level: configSet.level,
      // Customer data stays off every line: what's logged, the message, bound fields (see `redactBindings`), and the
      // request, response and error pino serializes. pino-http runs pino's serializers first and hands these the result.
      formatters: { log: (object) => redactLoggedObject(object as LoggedRecord) },
      serializers: { req: serializeRequest, res: serializeResponse, err: serializeError },
      hooks: {
        logMethod(args, method) {
          method.apply(this, maskLogArguments(args) as Parameters<typeof method>);
        },
      },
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

  return {
    exclude: [
      { path: '*/health-check', method: RequestMethod.GET },
      { path: '/v1/internal/subscriber-online-state', method: RequestMethod.POST },
    ],
    assignResponse: true,
    pinoHttp: {
      // One root for lines written inside a request and outside one. Without it nestjs-pino builds a second root for
      // the lines outside a request, whose error serializer pino-http never wrapped.
      logger: redactBindings(logger),
      // The root's serializers already are pino-http's: wrapping them again would put pino-http's defaults back.
      wrapSerializers: false,
      autoLogging: false,
      customProps: settings.customProps,
    },
  };
}

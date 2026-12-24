import './instrument';

import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import {
  getErrorInterceptor,
  // biome-ignore lint/style/noRestrictedImports: <explanation> x
  Logger,
  type NovuTlsConfig,
  PinoLogger,
  RequestLogRepository,
  toNovuTlsServerOptions,
} from '@novu/application-generic';
import { JobTopicNameEnum } from '@novu/shared';

import bodyParser from 'body-parser';
import helmet from 'helmet';
import { ResponseInterceptor } from './app/shared/framework/response.interceptor';
import { setupSwagger } from './app/shared/framework/swagger/swagger.controller';

import { accessLogMiddleware } from './app/shared/middleware/access-log.middleware';
import { auditRequestContextMiddleware } from './app/shared/middleware/audit-request-context.middleware';
import { RequestIdMiddleware } from './app/shared/middleware/request-id.middleware';
import { RequestLogSensitiveFields } from './app/shared/services/request-log-sensitive-fields.service';

import { AppModule } from './app.module';
import { CONTEXT_PATH, corsOptionsDelegate } from './config';
import { env, validateEnv, warnDeprecatedEnv } from './config/env';
import { AllExceptionsFilter } from './exception-filter';

const passport = require('passport');
const compression = require('compression');

const extendedBodySizeRoutes = [
  '/v1/events',
  '/v1/notification-templates',
  '/v1/workflows',
  '/v1/layouts',
  '/v1/bridge/sync',
  '/v1/bridge/diff',
  '/v1/novu/bridge',
  '/v1/bridge/novu',
  '/v1/environments/:environmentId/bridge',
  '/v2/workflows',
];

/*
 * Validate the ENV variables after launching SENTRY, so missing variables will report to sentry.
 *
 * The API only produces, and only to these three - inbound parse is enqueued
 * by the SMTP service and process-subscriber by the worker, so demanding
 * their queue urls here would block boot on config the API never reads.
 *
 * It needs the scheduler once BullMQ is gone because snooze puts a delayed
 * job on the standard queue, and a snooze beyond 900s can then only be
 * delivered by EventBridge.
 */
validateEnv({
  topics: [JobTopicNameEnum.STANDARD, JobTopicNameEnum.WORKFLOW, JobTopicNameEnum.WEB_SOCKETS],
  requiresScheduler: true,
});
warnDeprecatedEnv();
class BootstrapOptions {
  internalSdkGeneration?: boolean;
  tlsConfig?: NovuTlsConfig;
}

export async function bootstrap(
  bootstrapOptions?: BootstrapOptions
): Promise<{ app: INestApplication; document: Awaited<ReturnType<typeof setupSwagger>> }> {
  const agentRawBodyBuffer = (_req, _res, buffer, _encoding): void => {
    if (buffer?.length) {
      // eslint-disable-next-line no-param-reassign
      (_req as { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
    }
  };

  let rawBodyBuffer: undefined | ((...args) => void);
  /*
   * Always disable NestJS's internal body-parser. The manual app.use(bodyParser.*)
   * registrations below cover every route, so the internal parser is redundant.
   *
   * Keeping it on caused a latent double-parse: with @opentelemetry/instrumentation-express
   * active, each body-parser layer is wrapped in AsyncLocalStorageContextManager.run().
   * The internal parser would consume the request stream first; the manual parser then
   * failed inside raw-body with `InternalServerError: stream is not readable`.
   */
  // abortOnError: false so init errors reach runWithHydratedSecrets instead of process.abort(), which drops New Relic data.
  const nestOptions: Record<string, boolean> = { bodyParser: false, abortOnError: false };

  if (env.NOVU_ENTERPRISE === 'true' || env.CI_EE_TEST) {
    rawBodyBuffer = agentRawBodyBuffer;
    nestOptions.rawBody = true;
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    ...nestOptions,
    ...(bootstrapOptions?.tlsConfig && { httpsOptions: toNovuTlsServerOptions(bootstrapOptions.tlsConfig) }),
  });

  // NestJS 11 defaults to Express v5's simple query parser; keep extended parsing for nested/array query params.
  app.set('query parser', 'extended');

  app.enableVersioning({
    type: VersioningType.URI,
    prefix: `${CONTEXT_PATH}v`,
    defaultVersion: '1',
  });

  const logger = await app.resolve(PinoLogger);
  logger.setContext('Bootstrap');

  app.useLogger(app.get(Logger));
  app.flushLogs();

  const server = app.getHttpServer();
  logger.trace(`Server timeout: ${server.timeout}`);
  server.keepAliveTimeout = 61 * 1000;
  logger.trace(`Server keepAliveTimeout: ${server.keepAliveTimeout / 1000}s `);
  server.headersTimeout = 65 * 1000;
  logger.trace(`Server headersTimeout: ${server.headersTimeout / 1000}s `);

  app.use(helmet());
  app.enableCors(corsOptionsDelegate);

  app.use(passport.initialize());

  // Apply transaction ID middleware early in the request lifecycle
  const transactionIdMiddleware = new RequestIdMiddleware();
  app.use((req, res, next) => transactionIdMiddleware.use(req, res, next));

  // Before the body parsers, so a request they reject gets an access line too.
  app.use(accessLogMiddleware);

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      forbidUnknownValues: false,
    })
  );

  app.useGlobalInterceptors(new ResponseInterceptor());
  app.useGlobalInterceptors(getErrorInterceptor());

  /*
   * ~20 MB raw attachments become ~26.7 MB base64 JSON. Keep headroom above that so
   * trigger + internal bridge requests with large attachments are not rejected at 26 MB.
   */
  app.use(extendedBodySizeRoutes, bodyParser.json({ limit: '30mb' }));
  app.use(extendedBodySizeRoutes, bodyParser.urlencoded({ limit: '30mb', extended: true }));

  app.use('/v1/agents', bodyParser.json({ limit: '8mb', verify: agentRawBodyBuffer }));
  // Slack sends interactions and slash commands form-encoded; their signature covers the raw bytes in every edition.
  app.use('/v1/agents', bodyParser.urlencoded({ limit: '8mb', extended: true, verify: agentRawBodyBuffer }));

  // Add text/plain parser specifically for inbound webhooks (SNS confirmations)
  app.use(
    '/v2/inbound-webhooks/delivery-providers/:environmentId/:integrationId',
    bodyParser.text({ verify: rawBodyBuffer })
  );

  app.use((req, res, next) => {
    if (req.path.startsWith('/v1/better-auth')) {
      return next();
    }

    return bodyParser.json({ verify: rawBodyBuffer })(req, res, next);
  });

  app.use((req, res, next) => {
    if (req.path.startsWith('/v1/better-auth')) {
      return next();
    }

    return bodyParser.urlencoded({ extended: true, verify: rawBodyBuffer })(req, res, next);
  });

  app.use(
    compression({
      filter: (req, res) => {
        // the compression middleware buffers the response to compress it, which breaks SSE streaming
        if (res.getHeader('Content-Type') === 'text/event-stream') {
          return false;
        }

        return compression.filter(req, res);
      },
    })
  );

  /*
   * The last app-level middleware, so no middleware sits between it and the route handlers, where changes are
   * recorded and its context has to last.
   */
  app.use(auditRequestContextMiddleware);

  const document = await setupSwagger(app, bootstrapOptions?.internalSdkGeneration);

  /*
   * A PinoLogger, not the Nest `Logger` adapter: the adapter would log the filter's message text as `context`
   * and leave `msg` as the raw exception message.
   */
  app.useGlobalFilters(
    new AllExceptionsFilter(
      await app.resolve(PinoLogger),
      app.get(RequestLogRepository),
      app.get(RequestLogSensitiveFields)
    )
  );

  /*
   * Handle unhandled promise rejections
   * We explicitly crash the process on unhandled rejections as they indicate the application
   * is in an undefined state. NestJS can't handle these as they occur outside the event lifecycle.
   * According to Node.js docs, it's unsafe to resume normal operation after unhandled rejections.
   * We log these rejections with fatal level to ensure they are properly monitored and tracked.
   * See: https://nodejs.org/api/process.html#process_warning_using_uncaughtexception_correctly
   */
  process.on('unhandledRejection', (reason, promise) => {
    logger.fatal({
      err: reason,
      message: 'Unhandled promise rejection',
      promise,
    });
    process.exit(1);
  });

  await app.listen(env.PORT || 3000);

  app.enableShutdownHooks();

  logger.info(
    `Started application in NODE_ENV=${env.NODE_ENV} on port ${env.PORT} over ${
      bootstrapOptions?.tlsConfig ? 'https' : 'http'
    }.`
  );

  return { app, document };
}

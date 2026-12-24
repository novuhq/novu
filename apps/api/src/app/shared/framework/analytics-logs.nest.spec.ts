import type { AddressInfo } from 'node:net';
import {
  BadRequestException,
  Body,
  CallHandler,
  CanActivate,
  ConflictException,
  Controller,
  ExecutionContext,
  Get,
  INestApplication,
  Injectable,
  NestInterceptor,
  Param,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
  UsePipes,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { BaseCommand, FeatureFlagsService, PinoLogger, RequestLogRepository } from '@novu/application-generic';
import { ApiAuthSchemeEnum, createSensitiveFieldMatcher, FeatureFlagsKeysEnum } from '@novu/shared';
import bodyParser from 'body-parser';
import { expect } from 'chai';
import { Type } from 'class-transformer';
import { IsEmail, IsString, MinLength, ValidateNested } from 'class-validator';
import { Observable, of } from 'rxjs';
import { map } from 'rxjs/operators';
import sinon from 'sinon';
import { z } from 'zod';
import { AllExceptionsFilter } from '../../../exception-filter';
import { RequestIdMiddleware } from '../middleware/request-id.middleware';
import { RequestLogSensitiveFields } from '../services/request-log-sensitive-fields.service';
import { AnalyticsLogsGuard } from './analytics-logs.guard';
import { AnalyticsLogsInterceptor, AnalyticsStrategyEnum, LogAnalytics } from './analytics-logs.interceptor';

const API_KEY = '0123456789abcdef0123456789abc4f2';

/** Stands in for authentication: a secret API key, a dashboard session, or no credentials (a keyless call). */
@Injectable()
class SessionGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const [scheme, credential] = request.headers.authorization?.split(' ') ?? [];

    if (scheme === ApiAuthSchemeEnum.API_KEY && credential !== API_KEY) {
      throw new UnauthorizedException('API Key not found');
    }

    if (scheme === ApiAuthSchemeEnum.API_KEY || scheme === ApiAuthSchemeEnum.BEARER) {
      request.user = { _id: 'user-id', organizationId: 'org-id', environmentId: 'env-id', scheme };
    }

    return true;
  }
}

/** Stands in for the subscriber JWT strategy, which leaves the subscriber as the session with the Bearer scheme. */
@Injectable()
class SubscriberSessionGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    context.switchToHttp().getRequest().user = {
      _id: 'subscriber-object-id',
      subscriberId: 'sub-1',
      organizationId: 'org-id',
      environmentId: 'env-id',
      scheme: ApiAuthSchemeEnum.BEARER,
    };

    return true;
  }
}

/**
 * Stands in for the interceptors registered before the analytics one, such as idempotency: on `x-outer` it rejects
 * the request before the handler, answers it from a cache without the handler, or fails once the handler returned.
 */
@Injectable()
class OuterTestInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const mode = context.switchToHttp().getRequest().headers['x-outer'];

    if (mode === 'reject') throw new ConflictException('Request with the same idempotency key is being processed');
    if (mode === 'replay') return of({ data: { subscriberId: 'sub-1' } });

    return next.handle().pipe(
      map((data) => {
        if (mode === 'fail-after-handler') throw new Error('Failed after the handler');

        return data;
      })
    );
  }
}

const heldRequest = { markEntered: () => {}, release: () => {} };

class SubscriberEmailTestDto {
  @IsEmail()
  email: string;
}

class CreateSubscribersBatchTestCommand extends BaseCommand {
  @ValidateNested({ each: true })
  @Type(() => SubscriberEmailTestDto)
  subscribers: SubscriberEmailTestDto[];
}

class ImportSubscribersTestDto {
  @ValidateNested({ each: true })
  @Type(() => SubscriberEmailTestDto)
  subscribers: SubscriberEmailTestDto[];
}

class CreateSubscriberTestCommand extends BaseCommand {
  @IsEmail()
  email: string;
}

@Controller('subscribers')
@UseGuards(SessionGuard)
class SubscribersTestController {
  @Get('/:subscriberId')
  getSubscriber(@Param('subscriberId') subscriberId: string) {
    return { data: { subscriberId, email: 'subscriber@example.com' } };
  }

  // Waits for the test to let it go, so the caller can hang up first; then fails.
  @Get('/:subscriberId/held')
  async getHeldSubscriber(): Promise<never> {
    const released = new Promise<void>((resolve) => {
      heldRequest.release = resolve;
    });
    heldRequest.markEntered();
    await released;

    throw new Error('Failed after the caller hung up');
  }

  // Validates like a use case command: a failure is a 422 that lists each invalid field with the value sent.
  @Post('/')
  createSubscriber(@Body() body: CreateSubscriberTestCommand) {
    CreateSubscriberTestCommand.create(body);

    return { data: body };
  }

  @Post('/:subscriberId/sync')
  syncSubscriber(): never {
    throw new Error('Provider replied: token sk_provider_secret is invalid');
  }

  @Post('/:subscriberId/notify')
  notifySubscriber(): never {
    throw new ServiceUnavailableException('Provider replied: token sk_provider_secret is invalid');
  }

  @Post('/:subscriberId/topics')
  updateTopics(): never {
    throw new BadRequestException(`Invalid topic keys: ${'x'.repeat(5000)}`);
  }

  // Validates the body with the API's global ValidationPipe settings: a failure lists its messages as `general`.
  @Post('/import')
  @UsePipes(new ValidationPipe({ transform: true, forbidUnknownValues: false }))
  importSubscribers(@Body() body: ImportSubscribersTestDto) {
    return { data: body };
  }

  @Post('/batch')
  createSubscribersBatch(@Body() body: CreateSubscribersBatchTestCommand) {
    CreateSubscribersBatchTestCommand.create(body);

    return { data: body };
  }

  @Post('/bulk')
  bulkCreateSubscribers(@Body() body: unknown) {
    z.object({ subscriberId: z.string().min(3) }).parse(body);

    return { data: body };
  }

  @Post('/bulk/batch')
  bulkCreateSubscribersBatch(@Body() body: unknown) {
    z.object({ subscribers: z.array(z.object({ subscriberId: z.string().min(3) })) }).parse(body);

    return { data: body };
  }
}

class CredentialsTestDto {
  @IsString()
  @MinLength(64)
  apiKey: string;
}

class CreateIntegrationTestCommand extends BaseCommand {
  @ValidateNested()
  @Type(() => CredentialsTestDto)
  credentials: CredentialsTestDto;
}

@Controller('integrations')
@UseGuards(SessionGuard)
class IntegrationsTestController {
  @Get('/')
  listIntegrations() {
    return { data: [{ providerId: 'sendgrid', credentials: { apiKey: 'SG.stored-credential' } }] };
  }

  @Post('/')
  createIntegration(@Body() body: CreateIntegrationTestCommand) {
    CreateIntegrationTestCommand.create(body);

    return { data: body };
  }
}

@Controller('events')
@UseGuards(SessionGuard)
class EventsTestController {
  @Post('/trigger')
  @LogAnalytics(AnalyticsStrategyEnum.EVENTS)
  trigger() {
    return { data: { acknowledged: true, status: 'processed', transactionId: 'txn-1' } };
  }

  @Post('/trigger/bulk')
  @LogAnalytics(AnalyticsStrategyEnum.EVENTS_BULK)
  triggerBulk(): never {
    throw new BadRequestException('Workflow not found');
  }
}

@Controller('inbox')
@UseGuards(SubscriberSessionGuard)
class InboxTestController {
  @Get('/notifications')
  listNotifications() {
    return { data: [] };
  }
}

/*
 * Boots Nest with the real analytics guard, interceptor and exception filter, in the order `app.module.ts` and
 * `bootstrap.ts` register them, to show which requests get a ClickHouse row and what it keeps.
 */
describe('Request logs in a Nest app', () => {
  const originalAnalyticsLogsEnabled = process.env.IS_ANALYTICS_LOGS_ENABLED;
  const logger = { setContext: sinon.stub(), debug: sinon.stub(), warn: sinon.stub(), error: sinon.stub() };
  const requestLogRepository = { create: sinon.stub() };
  const featureFlagsService = { getFlag: sinon.stub() };
  const requestLogSensitiveFields = { forSession: sinon.stub() };
  let app: INestApplication;
  let baseUrl: string;

  before(async () => {
    process.env.IS_ANALYTICS_LOGS_ENABLED = 'true';

    const moduleRef = await Test.createTestingModule({
      controllers: [SubscribersTestController, IntegrationsTestController, EventsTestController, InboxTestController],
      providers: [
        SessionGuard,
        SubscriberSessionGuard,
        { provide: APP_GUARD, useClass: AnalyticsLogsGuard },
        { provide: APP_INTERCEPTOR, useClass: OuterTestInterceptor },
        { provide: APP_INTERCEPTOR, useClass: AnalyticsLogsInterceptor },
        { provide: RequestLogRepository, useValue: requestLogRepository },
        { provide: PinoLogger, useValue: logger },
        { provide: FeatureFlagsService, useValue: featureFlagsService },
        { provide: RequestLogSensitiveFields, useValue: requestLogSensitiveFields },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false, bodyParser: false });
    app.enableVersioning({ type: VersioningType.URI, prefix: 'v', defaultVersion: '1' });
    const requestIdMiddleware = new RequestIdMiddleware();
    app.use((req, res, next) => requestIdMiddleware.use(req, res, next));
    app.use(bodyParser.json());
    app.useGlobalFilters(
      new AllExceptionsFilter(logger as never, requestLogRepository as never, requestLogSensitiveFields as never)
    );
    await app.listen(0, '127.0.0.1');

    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}/`;
  });

  after(async () => {
    process.env.IS_ANALYTICS_LOGS_ENABLED = originalAnalyticsLogsEnabled;
    await app?.close();
  });

  beforeEach(() => {
    requestLogRepository.create.reset();
    requestLogRepository.create.resolves();
    featureFlagsService.getFlag.reset();
    featureFlagsService.getFlag.resolves(true);
    requestLogSensitiveFields.forSession.reset();
    requestLogSensitiveFields.forSession.resolves(undefined);
  });

  async function call(method: string, path: string, headers: Record<string, string> = {}, body?: unknown) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    await response.text();

    return response.status;
  }

  /**
   * The rows written once `count` of them are in, and a moment more for one that shouldn't be there. An API key
   * request's row is written when its response closes, after the caller has the response.
   */
  async function storedRows(count = 0): Promise<Record<string, unknown>[]> {
    for (let attempt = 0; attempt < 400 && requestLogRepository.create.callCount < count; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await new Promise((resolve) => setTimeout(resolve, 50));

    return requestLogRepository.create.getCalls().map((createCall) => createCall.args[0]);
  }

  describe('a request made with a secret API key', () => {
    it('writes no row when the organization has not turned on request logs', async () => {
      featureFlagsService.getFlag.resolves(false);

      expect(await call('GET', 'v1/subscribers/sub-1', { authorization: `ApiKey ${API_KEY}` })).to.equal(200);

      expect(await storedRows()).to.deep.equal([]);
      expect(featureFlagsService.getFlag.calledOnce).to.equal(true);
      expect(featureFlagsService.getFlag.firstCall.args[0]).to.deep.include({
        key: FeatureFlagsKeysEnum.IS_API_KEY_REQUEST_LOGS_ENABLED,
        defaultValue: false,
        organization: { _id: 'org-id' },
        environment: { _id: 'env-id' },
      });
    });

    it('writes no row when IS_ANALYTICS_LOGS_ENABLED is off, without reading the flag', async () => {
      process.env.IS_ANALYTICS_LOGS_ENABLED = 'false';

      try {
        expect(await call('GET', 'v1/subscribers/sub-1', { authorization: `ApiKey ${API_KEY}` })).to.equal(200);
      } finally {
        process.env.IS_ANALYTICS_LOGS_ENABLED = 'true';
      }

      expect(await storedRows()).to.deep.equal([]);
      expect(featureFlagsService.getFlag.called).to.equal(false);
    });

    it('answers as usual and writes no row when the flag cannot be read', async () => {
      featureFlagsService.getFlag.rejects(new Error('LaunchDarkly is unavailable'));
      logger.warn.resetHistory();

      expect(await call('GET', 'v1/subscribers/sub-1', { authorization: `ApiKey ${API_KEY}` })).to.equal(200);
      expect(await call('POST', 'v1/subscribers/sub-1/notify', { authorization: `ApiKey ${API_KEY}` })).to.equal(503);
      expect(
        await call('GET', 'v1/subscribers/sub-1', { authorization: `ApiKey ${API_KEY}`, 'x-outer': 'reject' })
      ).to.equal(409);

      expect(await storedRows()).to.deep.equal([]);
      expect(logger.warn.callCount).to.equal(3);
    });

    it('writes one row, with the status the caller got, when the request fails after the handler returned', async () => {
      const status = await call('GET', 'v1/subscribers/sub-1', {
        authorization: `ApiKey ${API_KEY}`,
        'x-outer': 'fail-after-handler',
      });
      const rows = await storedRows(1);

      expect(status).to.equal(500);
      expect(rows).to.have.length(1);
      expect(rows[0]).to.include({ status_code: 500 });
      expect(featureFlagsService.getFlag.calledOnce).to.equal(true);
    });

    it('writes one row with status 499 for a request the caller hung up on', async () => {
      const entered = new Promise<void>((resolve) => {
        heldRequest.markEntered = resolve;
      });
      const hangUp = new AbortController();
      const request = fetch(`${baseUrl}v1/subscribers/sub-1/held`, {
        headers: { authorization: `ApiKey ${API_KEY}` },
        signal: hangUp.signal,
      }).catch(() => undefined);

      await entered;
      hangUp.abort();
      await request;
      const rowsAfterHangUp = await storedRows(1);
      heldRequest.release();

      expect(rowsAfterHangUp).to.have.length(1);
      expect(rowsAfterHangUp[0]).to.include({ url_pattern: '/v1/subscribers/:subscriberId/held', status_code: 499 });
      expect(await storedRows(2)).to.have.length(1);
    });

    it('stores the time the request started, not the time its response closed', async () => {
      const entered = new Promise<void>((resolve) => {
        heldRequest.markEntered = resolve;
      });
      const sentAt = Date.now();
      const request = call('GET', 'v1/subscribers/sub-1/held', { authorization: `ApiKey ${API_KEY}` });

      await entered;
      const enteredAt = Date.now();
      await new Promise((resolve) => setTimeout(resolve, 300));
      heldRequest.release();
      expect(await request).to.equal(500);
      const [row] = await storedRows(1);

      expect(new Date(`${String(row.created_at)}Z`).getTime()).to.be.within(sentAt, enteredAt);
      expect(row.duration_ms).to.be.at.least(300);
    });

    it('writes a row for a request rejected before the handler or answered without it', async () => {
      expect(
        await call('GET', 'v1/subscribers/sub-1', { authorization: `ApiKey ${API_KEY}`, 'x-outer': 'reject' })
      ).to.equal(409);
      expect(
        await call('GET', 'v1/subscribers/sub-1', { authorization: `ApiKey ${API_KEY}`, 'x-outer': 'replay' })
      ).to.equal(200);
      const rows = await storedRows(2);

      expect(rows.map((row) => [row.status_code, row.response_body])).to.deep.equal([
        [
          409,
          JSON.stringify({
            statusCode: 409,
            message: 'Request with the same idempotency key is being processed',
            path: '/v1/subscribers/sub-1',
          }),
        ],
        [200, ''],
      ]);
    });

    it('writes one row with the key ending and the route, but no bodies, transaction id or query string', async () => {
      const status = await call('GET', 'v1/subscribers/sub-1?email=subscriber%40example.com', {
        authorization: `ApiKey ${API_KEY}`,
        'user-agent': 'novu-sdk',
      });
      const rows = await storedRows(1);

      expect(status).to.equal(200);
      expect(rows).to.have.length(1);
      expect(rows[0]).to.include({
        method: 'GET',
        url_pattern: '/v1/subscribers/:subscriberId',
        path: '/v1/subscribers/sub-1',
        url: '/v1/subscribers/sub-1',
        status_code: 200,
        user_agent: 'novu-sdk',
        api_key_last4: 'c4f2',
        transaction_id: '',
        request_body: '',
        response_body: '',
        source: 'http',
        auth_type: ApiAuthSchemeEnum.API_KEY,
        organization_id: 'org-id',
        environment_id: 'env-id',
        user_id: 'user-id',
      });
      expect(rows[0].id).to.match(/^req_/);
      expect(rows[0].duration_ms).to.be.a('number');
      expect(requestLogRepository.create.firstCall.args[1]).to.deep.equal({
        organizationId: 'org-id',
        environmentId: 'env-id',
        userId: 'user-id',
      });
    });
  });

  describe('a request made without a secret API key', () => {
    it('writes no row and reads no flag for a dashboard session, an Inbox subscriber or a keyless call', async () => {
      expect(await call('GET', 'v1/subscribers/sub-1', { authorization: 'Bearer dashboard-session-token' })).to.equal(
        200
      );
      expect(await call('GET', 'v1/inbox/notifications', { authorization: 'Bearer subscriber-token' })).to.equal(200);
      expect(await call('GET', 'v1/subscribers/sub-1')).to.equal(200);

      expect(await storedRows()).to.deep.equal([]);
      expect(featureFlagsService.getFlag.called).to.equal(false);
    });

    it('writes no row for a key that resolves to no environment', async () => {
      expect(
        await call('GET', 'v1/subscribers/sub-1', { authorization: 'ApiKey ffffffffffffffffffffffffffffffff' })
      ).to.equal(401);

      expect(await storedRows()).to.deep.equal([]);
      expect(featureFlagsService.getFlag.called).to.equal(false);
    });
  });

  describe('the stored error body of an API key request', () => {
    async function storedErrorBody(path: string, body: unknown) {
      const status = await call('POST', path, { authorization: `ApiKey ${API_KEY}` }, body);
      const rows = await storedRows(1);

      expect(rows).to.have.length(1);
      expect(rows[0].request_body).to.equal('');

      return { status, responseBody: rows[0].response_body as string };
    }

    it('keeps each invalid field with its messages but not the value sent', async () => {
      const { status, responseBody } = await storedErrorBody('v1/subscribers?token=query-secret', {
        email: 'value-sent-by-the-caller',
      });

      expect(status).to.equal(422);
      expect(responseBody).not.to.include('value-sent-by-the-caller');
      expect(JSON.parse(responseBody)).to.deep.equal({
        statusCode: 422,
        message: 'Validation failed for CreateSubscriberTestCommand: email: email must be an email',
        path: '/v1/subscribers',
        errors: { email: { messages: ['email must be an email'] } },
      });
    });

    it('keeps the field and message of a Zod validation error', async () => {
      const { status, responseBody } = await storedErrorBody('v1/subscribers/bulk', { subscriberId: 'ab' });
      const stored = JSON.parse(responseBody);

      expect(status).to.equal(400);
      expect(stored).to.include({ statusCode: 400, message: 'Zod Validation Failed', path: '/v1/subscribers/bulk' });
      expect(Object.keys(stored.errors)).to.deep.equal(['subscriberId']);
      expect(stored.errors.subscriberId.messages).to.have.length(1);
      expect(stored.errors.subscriberId.messages[0]).to.be.a('string');
      expect(responseBody).not.to.include('"ab"');
    });

    it('stores no body at all for an integrations route, whatever the status', async () => {
      expect(await call('GET', 'v1/integrations', { authorization: `ApiKey ${API_KEY}` })).to.equal(200);
      expect(
        await call(
          'POST',
          'v1/integrations',
          { authorization: `ApiKey ${API_KEY}` },
          { credentials: { apiKey: 'SG.credential-secret' } }
        )
      ).to.equal(422);
      const rows = await storedRows(2);

      expect(rows.map((row) => [row.url_pattern, row.status_code, row.request_body, row.response_body])).to.deep.equal([
        ['/v1/integrations', 200, '', ''],
        ['/v1/integrations', 422, '', ''],
      ]);
    });

    it('keeps only a generic message and the error id of a 5xx', async () => {
      const response = await fetch(`${baseUrl}v1/subscribers/sub-1/sync`, {
        method: 'POST',
        headers: { authorization: `ApiKey ${API_KEY}` },
      });
      const { errorId } = await response.json();
      expect(await call('POST', 'v1/subscribers/sub-1/notify', { authorization: `ApiKey ${API_KEY}` })).to.equal(503);
      const rows = await storedRows(2);

      expect(response.status).to.equal(500);
      expect(errorId).to.be.a('string');
      expect(rows.map((row) => JSON.parse(row.response_body as string))).to.deep.equal([
        { statusCode: 500, message: 'Internal Server Error', errorId },
        { statusCode: 503, message: 'Service Unavailable' },
      ]);
    });

    it('keeps the first field errors that fit within 2 KB of a command 422 with many fields', async () => {
      const subscribers = Array.from({ length: 30 }, (_, index) => ({ email: `value-sent-${index}` }));
      const { status, responseBody } = await storedErrorBody('v1/subscribers/batch', { subscribers });
      const stored = JSON.parse(responseBody);
      const fields = Object.keys(stored.errors);

      expect(status).to.equal(422);
      expect(responseBody.length).to.be.at.most(2048);
      expect(stored.message).to.include('subscribers.29.email: email must be an email');
      expect(fields[0]).to.equal('subscribers.0.email');
      expect(fields.length).to.be.within(1, 29);
      expect(responseBody).not.to.include('value-sent');
    });

    it('keeps the first messages that fit within 2 KB of a DTO validation 422 with many fields', async () => {
      const subscribers = Array.from({ length: 60 }, (_, index) => ({ email: `value-sent-${index}` }));
      const { status, responseBody } = await storedErrorBody('v1/subscribers/import', { subscribers });
      const stored = JSON.parse(responseBody);

      expect(status).to.equal(422);
      expect(responseBody.length).to.be.at.most(2048);
      expect(stored.message).to.equal('Validation Error');
      expect(stored.errors.general.messages[0]).to.equal('subscribers.0.email must be an email');
      expect(stored.errors.general.messages.length).to.be.within(1, 59);
      expect(responseBody).not.to.include('value-sent');
    });

    it('keeps the first field errors that fit within 2 KB of a Zod 400 with many fields', async () => {
      const subscribers = Array.from({ length: 60 }, () => ({ subscriberId: 'ab' }));
      const { status, responseBody } = await storedErrorBody('v1/subscribers/bulk/batch', { subscribers });
      const stored = JSON.parse(responseBody);
      const fields = Object.keys(stored.errors);

      expect(status).to.equal(400);
      expect(responseBody.length).to.be.at.most(2048);
      expect(stored.message).to.equal('Zod Validation Failed');
      expect(fields[0]).to.equal('subscribers.0.subscriberId');
      expect(fields.length).to.be.within(1, 59);
      expect(responseBody).not.to.include('"ab"');
    });

    it('shortens a long message, so the body stays valid JSON within 2 KB', async () => {
      const { status, responseBody } = await storedErrorBody('v1/subscribers/sub-1/topics', {});
      const stored = JSON.parse(responseBody);

      expect(status).to.equal(400);
      expect(responseBody.length).to.be.within(2000, 2048);
      expect(stored).to.include({ statusCode: 400, path: '/v1/subscribers/sub-1/topics' });
      expect(stored.message).to.match(/^Invalid topic keys: x+…$/);
    });
  });

  describe('a trigger, on a route decorated with @LogAnalytics', () => {
    const triggerBody = { name: 'welcome', to: 'sub-1', payload: { code: '1234' } };

    it('keeps both bodies, the full URL and the transaction id, adds the key ending, and reads no flag', async () => {
      featureFlagsService.getFlag.resolves(false);

      const status = await call(
        'POST',
        'v1/events/trigger?source=sdk',
        { authorization: `ApiKey ${API_KEY}` },
        triggerBody
      );
      const rows = await storedRows(1);

      expect(status).to.equal(201);
      expect(rows).to.have.length(1);
      expect(rows[0]).to.include({
        url: '/v1/events/trigger?source=sdk',
        url_pattern: '/v1/events/trigger',
        status_code: 201,
        transaction_id: 'txn-1',
        request_body: JSON.stringify(triggerBody),
        response_body: JSON.stringify({ data: { acknowledged: true, status: 'processed', transactionId: 'txn-1' } }),
        api_key_last4: 'c4f2',
      });
      expect(featureFlagsService.getFlag.called).to.equal(false);
    });

    it('keeps the whole error response of a failed trigger', async () => {
      const status = await call(
        'POST',
        'v1/events/trigger/bulk?source=sdk',
        { authorization: `ApiKey ${API_KEY}` },
        {
          events: [triggerBody],
        }
      );
      const rows = await storedRows(1);

      expect(status).to.equal(400);
      expect(rows).to.have.length(1);
      expect(rows[0]).to.include({
        url: '/v1/events/trigger/bulk?source=sdk',
        status_code: 400,
        request_body: JSON.stringify({ events: [triggerBody] }),
        api_key_last4: 'c4f2',
      });
      expect(JSON.parse(rows[0].response_body as string)).to.include({
        statusCode: 400,
        message: 'Workflow not found',
        path: '/v1/events/trigger/bulk?source=sdk',
      });
    });

    it('leaves the key ending empty for a trigger from a dashboard session', async () => {
      expect(
        await call('POST', 'v1/events/trigger', { authorization: 'Bearer dashboard-session-token' }, triggerBody)
      ).to.equal(201);
      const rows = await storedRows(1);

      expect(rows).to.have.length(1);
      expect(rows[0]).to.include({ auth_type: ApiAuthSchemeEnum.BEARER, api_key_last4: '' });
    });
  });

  describe("with Filter on, the organization's words", () => {
    const headers = { authorization: `ApiKey ${API_KEY}` };
    const triggerBody = { name: 'welcome', to: 'sub-1', payload: { code: '1234', name: 'Ada' } };

    beforeEach(() => {
      requestLogSensitiveFields.forSession.resolves(createSensitiveFieldMatcher(['code', 'token', 'subscriberId']));
    });

    it("are read with the session that made the request, and filter a trigger's body and query", async () => {
      expect(await call('POST', 'v1/events/trigger?token=abc123', headers, triggerBody)).to.equal(201);
      const rows = await storedRows(1);

      expect(requestLogSensitiveFields.forSession.firstCall.args[0]).to.include({
        organizationId: 'org-id',
        environmentId: 'env-id',
      });
      expect(rows[0]).to.include({ url: '/v1/events/trigger?token=[filtered]', transaction_id: 'txn-1' });
      expect(JSON.parse(rows[0].request_body as string).payload).to.deep.equal({ code: '[filtered]', name: 'Ada' });
    });

    it("filter a failed trigger's row, and keep its status code", async () => {
      expect(await call('POST', 'v1/events/trigger/bulk?token=abc123', headers, { events: [triggerBody] })).to.equal(
        400
      );
      const rows = await storedRows(1);

      expect(JSON.stringify(rows)).not.to.include('abc123').and.not.to.include('1234');
      expect(JSON.parse(rows[0].response_body as string)).to.include({
        statusCode: 400,
        path: '/v1/events/trigger/bulk?token=[filtered]',
      });
    });

    it('filter the route parameters of a request made with a secret API key', async () => {
      expect(await call('GET', 'v1/subscribers/sub-1', headers)).to.equal(200);
      const rows = await storedRows(1);

      expect(rows[0]).to.include({ url: '/v1/subscribers/[filtered]', path: '/v1/subscribers/[filtered]' });
    });

    it("leave no row, and the request answered, when they can't be read", async () => {
      requestLogSensitiveFields.forSession.rejects(new Error('organization read failed'));

      expect(await call('POST', 'v1/events/trigger', headers, triggerBody)).to.equal(201);
      expect(await call('POST', 'v1/events/trigger/bulk', headers, { events: [triggerBody] })).to.equal(400);
      expect(await call('GET', 'v1/subscribers/sub-1', headers)).to.equal(200);

      expect(await storedRows()).to.deep.equal([]);
      expect(requestLogSensitiveFields.forSession.callCount).to.equal(3);
    });
  });

  it('never stores the key, the Authorization header, a value sent or a query string', async () => {
    const headers = { authorization: `ApiKey ${API_KEY}` };

    await call('GET', 'v1/subscribers/sub-1?token=query-secret', headers);
    await call('POST', 'v1/subscribers?token=query-secret', headers, { email: 'credential-secret' });
    await call('POST', 'v1/integrations?token=query-secret', headers, { credentials: { apiKey: 'credential-secret' } });
    await call('GET', 'v1/integrations?token=query-secret', headers);
    await call('POST', 'v1/subscribers/sub-1/notify?token=query-secret', headers);
    await call('POST', 'v1/events/trigger', headers, { name: 'welcome', to: 'sub-1' });
    const rows = await storedRows(6);
    const stored = JSON.stringify(rows);

    expect(rows).to.have.length(6);
    expect(stored).not.to.include(API_KEY);
    expect(stored.toLowerCase()).not.to.include('authorization');
    expect(stored).not.to.include('credential-secret');
    expect(stored).not.to.include('SG.stored-credential');
    expect(stored).not.to.include('sk_provider_secret');
    expect(stored).not.to.include('query-secret');
  });
});

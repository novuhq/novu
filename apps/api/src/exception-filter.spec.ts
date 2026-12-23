import { PassThrough } from 'node:stream';
import { ArgumentsHost, BadRequestException, HttpStatus } from '@nestjs/common';
import bodyParser from 'body-parser';
import { expect } from 'chai';
import sinon from 'sinon';
import { AllExceptionsFilter } from './exception-filter';

function buildLogRequest(overrides: Record<string, unknown> = {}) {
  return {
    url: '/v1/test',
    originalUrl: '/v1/test',
    path: '/v1/test',
    hostname: 'localhost',
    method: 'GET',
    headers: { 'user-agent': 'mocha' },
    route: { path: '/v1/test' },
    body: {},
    _nvRequestId: 'req_123',
    _shouldLogAnalytics: true,
    user: {
      _id: 'u1',
      organizationId: 'o1',
      environmentId: 'e1',
      scheme: 'Bearer',
    },
    ...overrides,
  };
}

type LoggerStub = {
  error: sinon.SinonStub;
  warn: sinon.SinonStub;
};

type RequestLogRepositoryStub = {
  create: sinon.SinonStub;
};

function buildHost({
  request,
  response,
}: {
  request: Record<string, unknown>;
  response: { status: sinon.SinonStub; json: sinon.SinonStub };
}): ArgumentsHost {
  const httpHost = {
    getRequest: () => request,
    getResponse: () => response,
    getNext: () => undefined,
  };

  return {
    switchToHttp: () => httpHost,
  } as unknown as ArgumentsHost;
}

describe('AllExceptionsFilter', () => {
  let logger: LoggerStub;
  let requestLogRepository: RequestLogRepositoryStub;
  let filter: AllExceptionsFilter;
  let unhandledRejections: unknown[];
  let unhandledRejectionListener: (reason: unknown) => void;

  beforeEach(() => {
    logger = {
      error: sinon.stub(),
      warn: sinon.stub(),
    };
    requestLogRepository = {
      create: sinon.stub(),
    };
    filter = new AllExceptionsFilter(
      logger as never,
      requestLogRepository as never,
      {
        forSession: sinon.stub().resolves(undefined),
      } as never
    );

    unhandledRejections = [];
    unhandledRejectionListener = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', unhandledRejectionListener);
  });

  afterEach(() => {
    process.removeListener('unhandledRejection', unhandledRejectionListener);
    sinon.restore();
  });

  it('should send the error response without awaiting the analytics log write', async () => {
    requestLogRepository.create.returns(new Promise(() => {}));

    const status = sinon.stub().returnsThis();
    const json = sinon.stub().returnsThis();
    const response = { status, json };
    const request = buildLogRequest();
    process.env.IS_ANALYTICS_LOGS_ENABLED = 'true';

    const host = buildHost({ request, response });
    const exception = new BadRequestException('boom');

    await filter.catch(exception, host);

    expect(status.calledWith(HttpStatus.BAD_REQUEST)).to.equal(true);
    expect(json.calledOnce).to.equal(true);
    expect(requestLogRepository.create.calledOnce).to.equal(true);
  });

  it('should catch a rejected ClickHouse write and log a warning instead of producing an unhandled rejection', async () => {
    const failure = new Error('clickhouse unavailable');
    requestLogRepository.create.rejects(failure);

    const status = sinon.stub().returnsThis();
    const json = sinon.stub().returnsThis();
    const response = { status, json };
    const request = buildLogRequest();
    process.env.IS_ANALYTICS_LOGS_ENABLED = 'true';

    const host = buildHost({ request, response });
    const exception = new BadRequestException('boom');

    await filter.catch(exception, host);

    // Allow the floating .catch handler to run.
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(status.calledWith(HttpStatus.BAD_REQUEST)).to.equal(true);
    expect(json.calledOnce).to.equal(true);
    expect(requestLogRepository.create.calledOnce).to.equal(true);
    expect(logger.warn.calledOnce).to.equal(true);
    const [logContext, logMessage] = logger.warn.firstCall.args;
    expect(logContext).to.deep.equal({ err: failure });
    expect(logMessage).to.equal('Failed to log analytics to ClickHouse after retries');
    expect(unhandledRejections).to.deep.equal([]);
  });

  it('should not call the request log repository when analytics logging is not enabled', async () => {
    const status = sinon.stub().returnsThis();
    const json = sinon.stub().returnsThis();
    const response = { status, json };
    const request = buildLogRequest({ _shouldLogAnalytics: false });
    process.env.IS_ANALYTICS_LOGS_ENABLED = 'true';

    const host = buildHost({ request, response });

    await filter.catch(new BadRequestException('boom'), host);

    expect(requestLogRepository.create.called).to.equal(false);
  });

  it('should not write a second response or reject when the response was already sent', async () => {
    const status = sinon.stub().throws(new Error('Cannot set headers after they are sent to the client'));
    const json = sinon.stub().returnsThis();
    const response = { status, json, headersSent: true };
    const host = buildHost({ request: buildLogRequest({ _shouldLogAnalytics: false }), response });

    await filter.catch(new Error('Cannot set headers after they are sent to the client'), host);

    expect(status.called).to.equal(false);
    expect(json.called).to.equal(false);
    expect(logger.warn.calledOnce).to.equal(true);
    expect(unhandledRejections).to.deep.equal([]);
  });

  describe('multer errors not translated by @nestjs/platform-express', () => {
    function buildMulterError(code: string, message: string, field?: string) {
      return Object.assign(new Error(message), { name: 'MulterError', code, field });
    }

    async function catchError(exception: unknown) {
      const status = sinon.stub().returnsThis();
      const json = sinon.stub().returnsThis();
      const host = buildHost({ request: buildLogRequest({ _shouldLogAnalytics: false }), response: { status, json } });

      await filter.catch(exception, host);

      return { status: status.firstCall.args[0], body: json.firstCall.args[0] };
    }

    it('should return 400 with the field name for an unexpected file field', async () => {
      const { status, body } = await catchError(
        buildMulterError('LIMIT_UNEXPECTED_FILE', 'Unexpected file field', 'file')
      );

      expect(status).to.equal(HttpStatus.BAD_REQUEST);
      expect(body.message).to.equal('Unexpected file field - file');
      expect(logger.error.called).to.equal(false);
    });

    it('should return 413 when the file exceeds the size limit', async () => {
      const { status } = await catchError(buildMulterError('LIMIT_FILE_SIZE', 'File too large', 'file'));

      expect(status).to.equal(HttpStatus.PAYLOAD_TOO_LARGE);
    });

    it('should still return 500 for unrelated errors', async () => {
      const { status } = await catchError(new Error('boom'));

      expect(status).to.equal(HttpStatus.INTERNAL_SERVER_ERROR);
    });
  });

  describe('body-parser errors', () => {
    /**
     * Runs a real body-parser JSON middleware against a fake request stream and returns
     * the error it passes to `next`, so the tests exercise the actual error objects.
     */
    function captureBodyParserError(drive: (req: PassThrough) => void, body = '{"a":1}'): Promise<unknown> {
      const req = Object.assign(new PassThrough(), {
        headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) },
        method: 'POST',
        url: '/v1/inbox/session',
      });

      return new Promise((resolve) => {
        bodyParser.json()(req as never, {} as never, (err?: unknown) => resolve(err));
        drive(req);
      });
    }

    async function catchError(exception: unknown) {
      const status = sinon.stub().returnsThis();
      const json = sinon.stub().returnsThis();
      const host = buildHost({ request: buildLogRequest({ _shouldLogAnalytics: false }), response: { status, json } });

      await filter.catch(exception, host);

      return { status: status.firstCall.args[0], body: json.firstCall.args[0] };
    }

    it('should return 400 without logging an error when the client aborts the request', async () => {
      const exception = await captureBodyParserError((req) => {
        req.write('{"a"');
        req.emit('aborted');
      });

      const { status, body } = await catchError(exception);

      expect(status).to.equal(HttpStatus.BAD_REQUEST);
      expect(body.message).to.equal('request aborted');
      expect(body.errorId).to.equal(undefined);
      expect(logger.error.called).to.equal(false);
    });

    it('should return 400 for a malformed JSON body', async () => {
      const malformed = '{"a":';
      const exception = await captureBodyParserError((req) => req.end(malformed), malformed);

      const { status } = await catchError(exception);

      expect(status).to.equal(HttpStatus.BAD_REQUEST);
      expect(logger.error.called).to.equal(false);
    });

    it('should still return 500 for errors with a 5xx status', async () => {
      const exception = Object.assign(new Error('internal'), { status: 503, expose: false });

      const { status } = await catchError(exception);

      expect(status).to.equal(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(logger.error.calledOnce).to.equal(true);
    });

    it('should still return 500 for 4xx-like errors that are not marked safe to expose', async () => {
      const exception = Object.assign(new Error('upstream said 404'), { status: 404 });

      const { status } = await catchError(exception);

      expect(status).to.equal(HttpStatus.INTERNAL_SERVER_ERROR);
    });
  });
});

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { HttpException } from '@nestjs/common';
import axios, { type AxiosError } from 'axios';
import { type Options as PinoHttpOptions, pinoHttp } from 'pino-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNestLoggingModuleOptions } from './index';

type LoggedError = {
  type?: string;
  message?: string;
  stack?: string;
  status?: number;
  method?: string;
  origin?: string;
  response?: Record<string, string>;
  reason?: string | Record<string, string>;
};

type LogLine = {
  msg?: string;
  req?: Record<string, string | number | undefined>;
  res?: Record<string, string | number | undefined>;
  err?: LoggedError;
  error?: LoggedError;
};

/** Customer data the tests log. None of it may appear on any line, wherever it sits in what was logged. */
const CUSTOMER_VALUES = [
  'jane@acme.test',
  'jane.work@acme.test',
  'deep@acme.test',
  '+15550100',
  'Jane',
  'https://cdn.acme.test/jane.png',
  'device-token-1',
  '424242',
  'secret-token-1',
  'secret-path-token',
  'query-token-1',
];

function expectNoCustomerData(lines: LogLine[]) {
  const output = JSON.stringify(lines);
  for (const value of CUSTOMER_VALUES) {
    expect(output).not.toContain(value);
  }
}

/**
 * The loggers the apps get, writing their lines to an array instead of stdout: the root, which writes lines outside a
 * request, and the logger pino-http makes from it for nestjs-pino's request middleware.
 */
function createLoggers() {
  const lines: LogLine[] = [];
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        lines.push(JSON.parse(line));
      }
      callback();
    },
  });
  const options = createNestLoggingModuleOptions({ serviceName: 'test', version: '0.0.0', silent: true, destination })
    .pinoHttp as PinoHttpOptions & Required<Pick<PinoHttpOptions, 'logger'>>;
  const root = options.logger;
  const requestLogger = pinoHttp(options).logger;

  return { root, requestLogger, lines };
}

describe('createNestLoggingModuleOptions', () => {
  it('writes only the id, method and path of a request, with a credential in the path masked', () => {
    const { requestLogger, lines } = createLoggers();
    const request = {
      id: 'req-1',
      method: 'GET',
      originalUrl: '/v1/agents/mcp/r/secret-path-token?email=jane@acme.test',
      query: { email: 'jane@acme.test' },
      params: { token: 'secret-path-token' },
      headers: { host: 'api.novu.test', authorization: 'ApiKey secret-token-1', 'novu-signature': 'query-token-1' },
    };

    requestLogger.child({ req: request }).info('Handled request');

    expect(lines[0].msg).toBe('Handled request');
    expect(lines[0].req).toEqual({ id: 'req-1', method: 'GET', url: '/v1/agents/mcp/r/:secret' });
    expectNoCustomerData(lines);
  });

  it('writes only the status of a response', () => {
    const { root, lines } = createLoggers();
    const response = {
      statusCode: 200,
      headersSent: true,
      getHeaders: () => ({ 'content-type': 'application/json', 'set-cookie': ['session_token=secret-token-1'] }),
    };

    root.info({ res: response }, 'Request completed');

    expect(lines[0].res).toEqual({ statusCode: 200 });
  });

  it('filters customer data out of a logged object, whatever the case, spelling or depth of its keys', () => {
    const { root, lines } = createLoggers();

    root.info(
      {
        subscriber: {
          subscriberId: 'subscriber-1',
          Email: 'jane@acme.test',
          user_email: 'jane.work@acme.test',
          phoneNumber: '+15550100',
          FirstName: 'Jane',
          avatarUrl: 'https://cdn.acme.test/jane.png',
          channels: [{ providerId: 'fcm', credentials: { deviceTokens: ['device-token-1'] } }],
        },
        recipientEmails: ['deep@acme.test'],
        a: { b: { c: { d: { e: { f: { g: { contactEmail: 'deep@acme.test' } } } } } } },
      },
      'Processed subscriber'
    );

    expect(lines[0].msg).toBe('Processed subscriber');
    expect(JSON.stringify(lines[0])).toContain('"subscriberId":"subscriber-1"');
    expect(JSON.stringify(lines[0])).toContain('"Email":"[filtered]"');
    expectNoCustomerData(lines);
  });

  it('keeps counts, flags and fields Novu fills safely, whose names match a sensitive word', () => {
    const { root, lines } = createLoggers();

    root.info(
      { usage: { totalTokens: 1200 }, hasChatWebhookUrl: true, apiKeyLast4: 'ab12', subscriberTokenError: 'expired' },
      'Copilot turn finished'
    );

    expect(lines[0]).toMatchObject({
      usage: { totalTokens: 1200 },
      hasChatWebhookUrl: true,
      apiKeyLast4: 'ab12',
      subscriberTokenError: 'expired',
    });
  });

  it("filters a subscriber's custom data and a message's content, but not names that only hold those words", () => {
    const { root, lines } = createLoggers();

    root.info(
      {
        to: '4155550100',
        subscriber: { subscriberId: 'subscriber-1', Data: { plan: 'Jane' } },
        message: { content: 'Hi Jane', subject: 'Welcome Jane', text: 'Hi Jane', contentType: 'text/html' },
        metadata: { region: 'eu' },
        toDate: '2026-12-21',
      },
      'Trigger received'
    );

    expect(lines[0]).toMatchObject({
      to: '[filtered]',
      subscriber: { subscriberId: 'subscriber-1', Data: '[filtered]' },
      message: { content: '[filtered]', subject: '[filtered]', text: '[filtered]', contentType: 'text/html' },
      metadata: { region: 'eu' },
      toDate: '2026-12-21',
    });
    expectNoCustomerData(lines);
  });

  it('filters numbers under a sensitive name unless they count, and keeps client IPs and base64', () => {
    const { root, lines } = createLoggers();

    root.info(
      {
        phone: 4155550100,
        creditCard: 4242424242424242,
        payloadSize: 120,
        ip_address: '10.0.0.1',
        remoteAddress: '10.0.0.2',
        digest: 'abc+1234567890xyz=',
      },
      'Request received'
    );

    expect(lines[0]).toMatchObject({
      phone: '[filtered]',
      creditCard: '[filtered]',
      payloadSize: 120,
      ip_address: '10.0.0.1',
      remoteAddress: '10.0.0.2',
      digest: 'abc+1234567890xyz=',
    });
  });

  it('masks email addresses and phone numbers that are percent-encoded, as in a path or a query', () => {
    const { requestLogger, lines } = createLoggers();

    requestLogger.child({ req: { id: 'req-1', method: 'GET', url: '/v2/subscribers/jane%40acme.test' } }).info('Read');
    requestLogger.info({ url: '/v2/subscribers?phone=%2B15550100' }, 'Searched');

    expect(lines[0].req).toEqual({ id: 'req-1', method: 'GET', url: '/v2/subscribers/[email]' });
    expect(JSON.stringify(lines[1])).toContain('phone=[phone]');
    expectNoCustomerData(lines);
  });

  it('masks email addresses used as field names', () => {
    const { root, lines } = createLoggers();

    root.info({ deliveries: { 'jane@acme.test': 'sent' } }, 'Delivered');

    expect(lines[0]).toMatchObject({ deliveries: { '[email]': 'sent' } });
  });

  it('writes the line without the object when listing its fields throws', () => {
    const { root, lines } = createLoggers();
    const object = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('Not listable');
        },
      }
    );

    expect(() => root.info(object, 'Still logged')).not.toThrow();
    expect(lines[0].msg).toBe('Still logged');
  });

  it('looks inside strings that hold JSON', () => {
    const { root, lines } = createLoggers();
    const body = {
      name: 'welcome',
      to: { subscriberId: 'subscriber-1', email: 'jane@acme.test' },
      payload: { otp: '424242' },
    };

    root.info({ requestBody: JSON.stringify(body) }, 'Trigger received');

    expect(JSON.stringify(lines[0])).toContain('welcome');
    expectNoCustomerData(lines);
  });

  it('masks email addresses and phone numbers in messages, interpolated values included', () => {
    const { root, lines } = createLoggers();

    root.info('Sent the welcome email to jane@acme.test and an SMS to +15550100');
    root.info('Sending to %s', 'jane.work@acme.test');

    expect(lines[0].msg).toBe('Sent the welcome email to [email] and an SMS to [phone]');
    expect(lines[1].msg).toBe('Sending to [email]');
    expectNoCustomerData(lines);
  });

  it('masks the query of a URL written into a message or an error, which can hold a credential', () => {
    const { root, lines } = createLoggers();
    const url = 'https://app.acme.test/api/novu?x-vercel-protection-bypass=secret-token-1&action=execute';

    root.error(`Bridge request timeout for \`${url}\``);
    root.error({ err: new Error(`Bridge request timeout for \`${url}\``) }, 'Job failed');

    expect(lines[0].msg).toBe('Bridge request timeout for `https://app.acme.test/api/novu?[query]`');
    expect(lines[1].err?.message).toBe('Bridge request timeout for `https://app.acme.test/api/novu?[query]`');
    expectNoCustomerData(lines);
  });

  it("writes the rest of the line when a field's getter throws", () => {
    const { root, lines } = createLoggers();
    const broken = {
      get detail(): string {
        throw new Error('Not readable');
      },
    };

    root.info(
      {
        jobId: 'job-1',
        broken,
        get topLevel(): string {
          throw new Error('Not readable');
        },
      },
      'Job started'
    );

    expect(lines[0]).toMatchObject({
      jobId: 'job-1',
      broken: { detail: '[Not checked]' },
      topLevel: '[Not checked]',
      msg: 'Job started',
    });
  });

  it('filters the objects a message interpolates', () => {
    const { root, lines } = createLoggers();

    root.info('Job started: %o', { id: 'job-1', payload: { otp: '424242' } });
    root.info({ jobId: 'job-1' }, 'Job data: %j', { to: { email: 'jane@acme.test' } });

    expect(lines[0].msg).toContain('job-1');
    expect(lines[1].msg).toContain('[filtered]');
    expectNoCustomerData(lines);
  });

  it("adds its causes to an error's message, and keeps what an HTTP exception's body says went wrong", () => {
    const { root, lines } = createLoggers();
    const cause = new Error('Response code 400 (Bad Request)');
    const error = new HttpException(
      { message: 'Bridge rejected the payload', code: 'INVALID_PAYLOAD', data: { received: '424242' } },
      400,
      { cause }
    );

    root.error({ err: error }, 'Job failed');

    expect(lines[0].err).toMatchObject({
      type: 'HttpException',
      message: 'Bridge rejected the payload: Response code 400 (Bad Request)',
      status: 400,
      response: { message: 'Bridge rejected the payload', code: 'INVALID_PAYLOAD' },
    });
    expect(Object.keys(lines[0].err ?? {}).at(-1)).toBe('stack');
    expectNoCustomerData(lines);
  });

  it('writes an error logged outside a request, without the customer data in its message', () => {
    const { root, lines } = createLoggers();

    root.error(new Error('No subscriber with email jane@acme.test'));

    expect(lines[0].msg).toBe('No subscriber with email [email]');
    expect(lines[0].err).toMatchObject({ type: 'Error', message: 'No subscriber with email [email]' });
    expect(lines[0].err?.stack).toContain('index.spec.ts');
    expectNoCustomerData(lines);
  });

  describe('a failed HTTP call', () => {
    let server: Server;
    let origin: string;

    beforeAll(async () => {
      server = createServer((_request, response) => {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'invalid', received: { email: 'jane.work@acme.test' } }));
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(() => {
      server.close();
    });

    async function callAndFail(): Promise<AxiosError> {
      return axios
        .post(
          `${origin}/hooks/secret-path-token?token=query-token-1`,
          { subscriber: { email: 'jane@acme.test', phone: '+15550100' }, payload: { otp: '424242' } },
          { headers: { Authorization: 'Bearer secret-token-1' } }
        )
        .then(
          () => {
            throw new Error('The call was expected to fail');
          },
          (error: AxiosError) => error
        );
    }

    it("writes what failed and the response's error fields, without its credentials, request, URL path or the rest of the response", async () => {
      const { requestLogger, lines } = createLoggers();
      const error = await callAndFail();

      requestLogger.error({ err: error }, 'Webhook call failed');

      expect(lines[0].err).toMatchObject({
        type: 'AxiosError',
        message: 'Request failed with status code 400',
        status: 400,
        method: 'POST',
        origin,
        reason: { error: 'invalid' },
      });
      expectNoCustomerData(lines);
    });

    it("writes the start of a provider's text response, with its addresses masked", () => {
      const { root, lines } = createLoggers();
      const error = Object.assign(new Error('Request failed with status code 404'), {
        config: { method: 'post', url: 'https://hooks.slack.test/services/secret-path-token' },
        response: { status: 404, data: `channel_not_found for jane@acme.test ${'x'.repeat(500)}` },
      });

      root.error({ err: error }, 'Slack call failed');

      expect(lines[0].err?.reason).toMatch(/^channel_not_found for \[email\] x+$/);
      expect(lines[0].err?.reason).toHaveLength(200);
      expectNoCustomerData(lines);
    });

    it("writes only the error fields of a JSON response read as text, and nothing of JSON it can't parse", () => {
      const { root, lines } = createLoggers();
      const failWith = (body: string) =>
        Object.assign(new Error('Response code 400 (Bad Request)'), {
          options: { method: 'POST', url: 'https://bridge.acme.test/api/novu' },
          response: { statusCode: 400, body },
        });

      root.error(
        { err: failWith('{"payload":{"otp":"424242"},"token":"secret-token-1","error":"invalid"}') },
        'Failed'
      );
      root.error({ err: failWith('{"payload":{"otp":"424242"},"token":"secret-to') }, 'Failed');

      expect(lines[0].err?.reason).toEqual({ error: 'invalid' });
      expect(lines[1].err?.reason).toBeUndefined();
      expectNoCustomerData(lines);
    });

    it('writes the same under any other key, inside a request or outside one', async () => {
      const { root, requestLogger, lines } = createLoggers();
      const error = await callAndFail();

      root.error({ error }, 'Webhook call failed');
      requestLogger.warn({ details: { cause: error } }, 'Webhook call failed');

      expect(lines[0].error).toMatchObject({ type: 'AxiosError', status: 400, origin });
      expect(JSON.stringify(lines[1])).toContain('"type":"AxiosError"');
      expectNoCustomerData(lines);
    });
  });

  it("filters customer data out of every logger's bound fields", () => {
    const { root, requestLogger, lines } = createLoggers();

    root.child({ subscriber: { subscriberId: 'subscriber-1', email: 'jane@acme.test' } }).info('Sending message');
    requestLogger.child({ jobId: 'job-1' }).child({ phone: '+15550100' }).info('Sending SMS');
    const assigned = requestLogger.child({});
    assigned.setBindings({ apiKey: 'secret-token-1' });
    assigned.info('Authenticated');

    expect(JSON.stringify(lines[0])).toContain('subscriber-1');
    expect(JSON.stringify(lines[1])).toContain('job-1');
    expect(JSON.stringify(lines[2])).toContain('"apiKey":"[filtered]"');
    expectNoCustomerData(lines);
  });

  it('logs an object that refers to itself without its customer data', () => {
    const { root, lines } = createLoggers();
    const job: Record<string, unknown> = { id: 'job-1', data: { payload: { email: 'jane@acme.test' } } };
    job.self = job;

    root.info({ job }, 'Job started');

    expect(JSON.stringify(lines[0])).toContain('job-1');
    expectNoCustomerData(lines);
  });

  it('leaves the logged object as it was', () => {
    const { root } = createLoggers();
    const subscriber = { subscriberId: 'subscriber-1', email: 'jane@acme.test', profile: '{"phone":"+15550100"}' };

    root.info({ subscriber }, 'Processed subscriber');

    expect(subscriber).toEqual({
      subscriberId: 'subscriber-1',
      email: 'jane@acme.test',
      profile: '{"phone":"+15550100"}',
    });
  });
});

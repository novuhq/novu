import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PinoLogger } from '@novu/application-generic';
import { expect } from 'chai';
import sinon from 'sinon';
import { ACCESS_LOG_MESSAGE, accessLogMiddleware, buildAccessLog } from './access-log.middleware';

const newrelic = require('newrelic');

const API_KEY = '0123456789abcdef0123456789abc4f2';
const SESSION_TOKEN = 'eyJhbGciOiJSUzI1NiJ9.payload.signature';
const MEASURED = { clientIp: '203.0.113.7', responseTime: 12 };

const USER_SESSION = {
  _id: 'user-id',
  organizationId: 'org-id',
  environmentId: 'env-id',
  scheme: 'Bearer',
  email: 'someone@example.com',
};

type RequestParts = {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
  routePath?: string;
  authScheme?: string;
  user?: Record<string, unknown>;
};

function buildRequest({
  method = 'GET',
  url = '/v1/environments/env-id/api-keys?token=query-secret',
  headers = {},
  routePath,
  authScheme,
  user,
}: RequestParts = {}) {
  return {
    method,
    url,
    originalUrl: url,
    headers,
    socket: { remoteAddress: '10.0.0.5' },
    route: routePath === undefined ? undefined : { path: routePath },
    authScheme,
    user,
  } as unknown as IncomingMessage;
}

function buildResponse({ statusCode = 200, writableEnded = true } = {}) {
  return Object.assign(new EventEmitter(), { statusCode, writableEnded }) as unknown as ServerResponse;
}

describe('buildAccessLog', () => {
  it('says who called which route, from where, and how it ended', () => {
    const req = buildRequest({
      headers: {
        authorization: `Bearer ${SESSION_TOKEN}`,
        'cf-ray': '8f1a2b3c4d5e6f70-FRA',
        'cf-ipcountry': 'DE',
        'user-agent': 'Mozilla/5.0',
        origin: 'https://dashboard.novu.co',
        'idempotency-key': 'evt_01h8x',
        'sentry-trace': 'a1b2c3d4e5f60718293a4b5c6d7e8f90-1234567890abcdef-1',
        'x-amzn-trace-id': 'Root=1-67891233-abcdef012345678912345678',
      },
      routePath: '/v1/environments/:environmentId/api-keys',
      authScheme: 'Bearer',
      user: USER_SESSION,
    });

    expect(buildAccessLog(req, buildResponse(), MEASURED)).to.deep.equal({
      method: 'GET',
      route: '/v1/environments/:environmentId/api-keys',
      path: '/v1/environments/env-id/api-keys',
      query: 'token=[filtered]',
      statusCode: 200,
      responseTime: 12,
      aborted: undefined,
      clientIp: '203.0.113.7',
      cfRay: '8f1a2b3c4d5e6f70-FRA',
      country: 'DE',
      userAgent: 'Mozilla/5.0',
      origin: 'https://dashboard.novu.co',
      idempotencyKey: 'evt_01h8x',
      sentryTrace: 'a1b2c3d4e5f60718293a4b5c6d7e8f90-1234567890abcdef-1',
      amznTraceId: 'Root=1-67891233-abcdef012345678912345678',
      authScheme: 'Bearer',
      organizationId: 'org-id',
      environmentId: 'env-id',
      userId: 'user-id',
      apiKeyLast4: undefined,
    });
  });

  it('identifies a secret key by its last four characters', () => {
    const req = buildRequest({
      headers: { authorization: `ApiKey ${API_KEY}` },
      authScheme: 'ApiKey',
      user: { ...USER_SESSION, scheme: 'ApiKey' },
    });

    expect(buildAccessLog(req, buildResponse(), MEASURED)).to.include({ authScheme: 'ApiKey', apiKeyLast4: 'c4f2' });
  });

  it('identifies a rejected secret key too', () => {
    const req = buildRequest({ headers: { authorization: `ApiKey ${API_KEY}` }, authScheme: 'ApiKey' });
    const line = buildAccessLog(req, buildResponse({ statusCode: 401 }), MEASURED);

    expect(line).to.include({ statusCode: 401, apiKeyLast4: 'c4f2' });
    expect(line.organizationId).to.equal(undefined);
  });

  it('leaves out the ending of a value too short to be a secret key', () => {
    const req = buildRequest({ headers: { authorization: 'ApiKey hunter2' }, authScheme: 'ApiKey' });

    expect(buildAccessLog(req, buildResponse(), MEASURED).apiKeyLast4).to.equal(undefined);
  });

  it('never logs a secret key sent without the ApiKey prefix', () => {
    // The guards keep the first word of the header as the scheme, which here is the key itself.
    const req = buildRequest({ headers: { authorization: API_KEY }, authScheme: API_KEY });
    const line = buildAccessLog(req, buildResponse({ statusCode: 401 }), MEASURED);

    expect(line.authScheme).to.equal('unknown');
    expect(JSON.stringify(line)).not.to.include(API_KEY);
  });

  it('keeps the scheme of a request that sent no credentials', () => {
    const req = buildRequest({ authScheme: 'None' });

    expect(buildAccessLog(req, buildResponse({ statusCode: 401 }), MEASURED).authScheme).to.equal('None');
  });

  it('falls back to the scheme of the session on routes without the user auth guard', () => {
    const req = buildRequest({ user: USER_SESSION });

    expect(buildAccessLog(req, buildResponse(), MEASURED).authScheme).to.equal('Bearer');
  });

  it('does not log the subscriber of an Inbox session as the user', () => {
    const req = buildRequest({
      user: { ...USER_SESSION, _id: 'subscriber-internal-id', subscriberId: 'subscriber-1' },
    });
    const line = buildAccessLog(req, buildResponse(), MEASURED);

    expect(line).to.include({ organizationId: 'org-id', environmentId: 'env-id' });
    expect(line.userId).to.equal(undefined);
    expect(JSON.stringify(line)).not.to.include('subscriber');
  });

  it('leaves out an empty environment', () => {
    const req = buildRequest({ user: { ...USER_SESSION, environmentId: '' } });

    expect(buildAccessLog(req, buildResponse(), MEASURED).environmentId).to.equal(undefined);
  });

  it('logs the route pattern and the path that was called without an API context path or the query string', () => {
    const req = buildRequest({
      url: '/api/v1/environments/env-id/api-keys?token=query-secret',
      routePath: '/api/v1/environments/:environmentId/api-keys',
    });

    expect(buildAccessLog(req, buildResponse(), MEASURED)).to.include({
      route: '/v1/environments/:environmentId/api-keys',
      path: '/v1/environments/env-id/api-keys',
    });
  });

  for (const [routePath, url, path] of [
    [
      '/v1/cli/device-sessions/:deviceCode/poll',
      '/v1/cli/device-sessions/param-secret/poll',
      '/v1/cli/device-sessions/:deviceCode/poll',
    ],
    ['/api/v1/agents/mcp/r/:token', '/api/v1/agents/mcp/r/param-secret', '/v1/agents/mcp/r/:token'],
    ['/v1/invites/:inviteToken/accept', '/v1/invites/param-secret/accept', '/v1/invites/:inviteToken/accept'],
    [
      '/v1/apps/:appId/secrets/:clientSecret',
      '/v1/apps/app-1/secrets/param-secret',
      '/v1/apps/app-1/secrets/:clientSecret',
    ],
    ['/v1/reset/:password', '/v1/reset/param-secret', '/v1/reset/:password'],
    ['/v1/hooks/:webhookSignature', '/v1/hooks/param-secret', '/v1/hooks/:webhookSignature'],
  ]) {
    it(`keeps the name of a credential param in the path of ${routePath}`, () => {
      const line = buildAccessLog(buildRequest({ url, routePath }), buildResponse(), MEASURED);

      expect(line.path).to.equal(path);
      expect(JSON.stringify(line)).not.to.include('param-secret');
    });
  }

  it('logs only the route when the path does not line up with a route that has a credential param', () => {
    const req = buildRequest({
      url: '/v1/cli/device-sessions/param-secret/extra/poll',
      routePath: '/v1/cli/device-sessions/:deviceCode/poll',
    });
    const line = buildAccessLog(req, buildResponse(), MEASURED);

    expect(line.path).to.equal('/v1/cli/device-sessions/:deviceCode/poll');
    expect(JSON.stringify(line)).not.to.include('param-secret');
  });

  it('keeps the path of a request that matched no route as it was sent, without the query string', () => {
    const req = buildRequest({ url: '/api/wp-admin/setup-config.php?step=1&token=query-secret' });
    const line = buildAccessLog(req, buildResponse({ statusCode: 404 }), MEASURED);

    expect(line).to.include({ route: undefined, path: '/api/wp-admin/setup-config.php' });
    expect(JSON.stringify(line)).not.to.include('query-secret');
  });

  it("keeps the path as sent on the logger's catch-all route, which answers a request no controller did", () => {
    const req = buildRequest({ url: '/wp-admin/v1/setup-config.php?step=1', routePath: '/{*path}' });

    expect(buildAccessLog(req, buildResponse({ statusCode: 404 }), MEASURED).path).to.equal(
      '/wp-admin/v1/setup-config.php'
    );
  });

  for (const [url, routePath, path] of [
    ['/v1/cli/device-sessions/param-secret/poll', undefined, '/v1/cli/device-sessions/:secret/poll'],
    ['/v1/cli/device-sessions/param-secret/poll', '/{*path}', '/v1/cli/device-sessions/:secret/poll'],
    ['/api/v1/agents/mcp/r/param-secret?x=1', '/{*path}', '/api/v1/agents/mcp/r/:secret'],
    ['/V1/CLI/Device-Sessions/param-secret/approve', '/{*path}', '/V1/CLI/Device-Sessions/:secret/approve'],
  ]) {
    it(`masks the credential in ${url} when no controller answered it`, () => {
      const line = buildAccessLog(buildRequest({ url, routePath }), buildResponse({ statusCode: 404 }), MEASURED);

      expect(line.path).to.equal(path);
      expect(JSON.stringify(line)).not.to.include('param-secret');
    });
  }

  it('cuts a long path short', () => {
    const subscriberPath = `/v1/subscribers/${'a'.repeat(1000)}`;
    const matched = buildRequest({ url: subscriberPath, routePath: '/v1/subscribers/:subscriberId' });
    const unmatched = buildRequest({ url: `/${'b'.repeat(1000)}` });

    expect(buildAccessLog(matched, buildResponse(), MEASURED).path).to.have.length(256);
    expect(buildAccessLog(unmatched, buildResponse(), MEASURED).path).to.have.length(256);
  });

  it('masks a credential param before cutting the path short', () => {
    const req = buildRequest({
      url: `/v1/cli/device-sessions/${'s'.repeat(1000)}/poll`,
      routePath: '/v1/cli/device-sessions/:deviceCode/poll',
    });

    expect(buildAccessLog(req, buildResponse(), MEASURED).path).to.equal('/v1/cli/device-sessions/:deviceCode/poll');
  });

  it('keeps the values of the query params it knows, in the order and encoding they were sent', () => {
    const query =
      'limit=10&offset=20&orderDirection=DESC&subscriberId=sub%2B1&statuses=sent&createdGte=2026-12-01T00%3A00%3A00Z';
    const req = buildRequest({ url: `/v2/subscribers?${query}`, routePath: '/v2/subscribers' });

    expect(buildAccessLog(req, buildResponse(), MEASURED)).to.include({ path: '/v2/subscribers', query });
  });

  // A key the API does not define may itself be a secret or personal data, and no shape or length tells them apart.
  for (const [description, pair, logged] of [
    ['a JWT sent as a bare key', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln', '[filtered]'],
    ['a secret key sent as a key', '0123456789abcdef0123456789abc4f2=1', '[filtered]=[filtered]'],
    ['an email sent as a key', 'jane%40acme.com=1', '[filtered]=[filtered]'],
    ['a misspelled param', 'subscriberID=leak-value', '[filtered]=[filtered]'],
    ['a param the API does not define', 'unknownParam=leak-value', '[filtered]=[filtered]'],
    ['a nested param', 'filter[name]=leak-value', '[filtered]=[filtered]'],
  ]) {
    it(`filters the name and value of ${description}`, () => {
      const req = buildRequest({ url: `/v1/notifications?limit=10&${pair}&page=2` });
      const line = buildAccessLog(req, buildResponse(), MEASURED);

      expect(line.query).to.equal(`limit=10&${logged}&page=2`);
      expect(JSON.stringify(line)).not.to.include(pair.split('=')[0]);
      expect(JSON.stringify(line)).not.to.include('leak-value');
    });
  }

  // Tokens, signatures, OAuth state and subscriber profile filters that real routes take in the query string.
  for (const name of [
    't',
    'sig',
    'exp',
    'state',
    'iss',
    'email',
    'phone',
    'name',
    'code',
    'token',
    'search',
    'query',
  ]) {
    it(`filters the value of the ${name} query param`, () => {
      const req = buildRequest({ url: `/v2/subscribers?${name}=leak-value&limit=10`, routePath: '/v2/subscribers' });
      const line = buildAccessLog(req, buildResponse(), MEASURED);

      expect(line.query).to.equal(`${name}=[filtered]&limit=10`);
      expect(JSON.stringify(line)).not.to.include('leak-value');
    });
  }

  it('keeps every value of a repeated or array query param it knows', () => {
    const req = buildRequest({
      url: '/v1/notifications?tags[]=a&tags[]=b&tags=c&tags%5B%5D=d&statuses[0]=sent&emails[]=jane%40acme.com&emails[]=x',
    });

    expect(buildAccessLog(req, buildResponse(), MEASURED).query).to.equal(
      'tags[]=a&tags[]=b&tags=c&tags%5B%5D=d&statuses[0]=sent&emails[]=[filtered]&emails[]=[filtered]'
    );
  });

  it('keeps a bare key the API defines, and filters one it does not', () => {
    const req = buildRequest({ url: '/v1/notifications?refresh&email&jane%40acme.com&limit=10' });
    const line = buildAccessLog(req, buildResponse(), MEASURED);

    expect(line.query).to.equal('refresh&email&[filtered]&limit=10');
    expect(JSON.stringify(line)).not.to.include('jane');
  });

  it('keeps the name of a known param sent percent-encoded, as it was sent', () => {
    const req = buildRequest({ url: '/v1/notifications?%65mail=jane%40acme.com&%6Cimit=10' });

    expect(buildAccessLog(req, buildResponse(), MEASURED).query).to.equal('%65mail=[filtered]&%6Cimit=10');
  });

  it('filters a query key with malformed percent-encoding, and keeps a known value as it was sent', () => {
    const req = buildRequest({ url: '/v1/notifications?%E0%A4%A=leak-value&limit=%E0%A4%A' });

    expect(buildAccessLog(req, buildResponse(), MEASURED).query).to.equal('[filtered]=[filtered]&limit=%E0%A4%A');
  });

  for (const url of ['/v1/notifications', '/v1/notifications?', '/v1/notifications?&&']) {
    it(`logs no query string for ${url}`, () => {
      const line = buildAccessLog(buildRequest({ url }), buildResponse(), MEASURED);

      expect(line).to.include({ path: '/v1/notifications', query: undefined });
    });
  }

  it('cuts a long query string short', () => {
    const req = buildRequest({ url: `/v1/notifications?subscriberId=${'a'.repeat(1000)}` });

    expect(buildAccessLog(req, buildResponse(), MEASURED).query).to.have.length(256);
  });

  it('keeps tokens, cookies, query values and the session out of the line', () => {
    const req = buildRequest({
      headers: {
        authorization: `Bearer ${SESSION_TOKEN}`,
        cookie: '__session=cookie-secret',
        'x-agent-inbox-dashboard-secret': 'header-secret',
        'novu-signature': 'signature-secret',
      },
      routePath: '/v1/environments/:environmentId/api-keys',
      authScheme: 'Bearer',
      user: USER_SESSION,
    });
    const built = buildAccessLog(req, buildResponse(), MEASURED);
    const line = JSON.stringify(built);

    expect(built.query).to.equal('token=[filtered]');

    for (const secret of [
      SESSION_TOKEN,
      'cookie-secret',
      'header-secret',
      'signature-secret',
      'query-secret',
      'someone@example.com',
    ]) {
      expect(line, secret).not.to.include(secret);
    }
  });

  it('cuts a long header value short', () => {
    const req = buildRequest({
      headers: {
        'user-agent': 'a'.repeat(1000),
        origin: 'b'.repeat(1000),
        'idempotency-key': 'c'.repeat(1000),
        'sentry-trace': 'd'.repeat(1000),
        'x-amzn-trace-id': 'e'.repeat(1000),
        'cf-ipcountry': 'f'.repeat(1000),
      },
    });
    const line = buildAccessLog(req, buildResponse(), MEASURED);

    expect(line.userAgent).to.have.length(256);
    expect(line.origin).to.have.length(256);
    expect(line.idempotencyKey).to.have.length(256);
    expect(line.sentryTrace).to.have.length(256);
    expect(line.amznTraceId).to.have.length(256);
    expect(line.country).to.have.length(256);
  });

  it('marks a request the caller hung up on', () => {
    const line = buildAccessLog(buildRequest(), buildResponse({ writableEnded: false }), MEASURED);

    expect(line.aborted).to.equal(true);
  });
});

describe('accessLogMiddleware', () => {
  const originalEnv = {
    IS_API_ACCESS_LOG_ENABLED: process.env.IS_API_ACCESS_LOG_ENABLED,
    CLIENT_IP_HEADER: process.env.CLIENT_IP_HEADER,
  };
  // nestjs-pino sets the root logger when the logger module starts, which no unit spec does.
  const rootLoggerHolder = PinoLogger as unknown as { root: unknown };
  const originalRootLogger = rootLoggerHolder.root;
  let info: sinon.SinonStub;
  let addCustomAttributes: sinon.SinonStub;

  beforeEach(() => {
    delete process.env.IS_API_ACCESS_LOG_ENABLED;
    process.env.CLIENT_IP_HEADER = 'cf-connecting-ip';
    info = sinon.stub();
    rootLoggerHolder.root = { info };
    addCustomAttributes = sinon.stub(newrelic, 'addCustomAttributes');
  });

  afterEach(() => {
    sinon.restore();
    rootLoggerHolder.root = originalRootLogger;

    for (const [name, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  function handle(req: IncomingMessage, res: ServerResponse = buildResponse()) {
    const next = sinon.stub();

    accessLogMiddleware(req, res, next);
    expect(next.calledOnce).to.equal(true);

    // The guards and the router fill these in after the middleware ran.
    return {
      close(routePath?: string, statusCode = 200) {
        Object.assign(req, { route: routePath === undefined ? undefined : { path: routePath } });
        Object.assign(res, { statusCode });
        res.emit('close');
      },
    };
  }

  it('writes one line on the root logger when the response closes', () => {
    const request = handle(buildRequest({ user: USER_SESSION }));

    expect(info.called).to.equal(false);

    request.close('/v1/environments');

    expect(info.calledOnce).to.equal(true);
    expect(info.firstCall.args[0]).to.include({ route: '/v1/environments', statusCode: 200, organizationId: 'org-id' });
    expect(info.firstCall.args[1]).to.equal(ACCESS_LOG_MESSAGE);
  });

  it('logs the IP it read when the request arrived', () => {
    const req = buildRequest({ headers: { 'cf-connecting-ip': '203.0.113.7' } });
    const request = handle(req);

    req.headers['cf-connecting-ip'] = '198.51.100.9';
    request.close('/v1/environments');

    expect(info.firstCall.args[0].clientIp).to.equal('203.0.113.7');
  });

  it('writes a line for a request that matched no route', () => {
    handle(buildRequest({ url: '/v1/does-not-exist' })).close(undefined, 404);

    expect(info.firstCall.args[0]).to.include({ statusCode: 404, path: '/v1/does-not-exist' });
  });

  it('writes a line for a query string with malformed percent-encoding', () => {
    handle(buildRequest({ url: '/v1/notifications?%E0%A4%A&%=1&limit=10' })).close('/v1/notifications');

    expect(info.calledOnce).to.equal(true);
    expect(info.firstCall.args[0].query).to.equal('[filtered]&[filtered]=[filtered]&limit=10');
  });

  for (const [method, routePath] of [
    ['POST', '/v1/internal/subscriber-online-state'],
    ['POST', '/v1/events/trigger'],
    ['POST', '/v1/events/trigger/bulk'],
    ['POST', '/api/v1/events/trigger'],
    ['POST', '/v1/environments/:environmentId/bridge'],
    ['GET', '/v1/inbox/notifications'],
    ['POST', '/api/v1/inbox/session'],
    ['POST', '/v1/widgets/session/initialize'],
  ]) {
    it(`writes a line for ${method} ${routePath}`, () => {
      handle(buildRequest({ method, user: USER_SESSION })).close(routePath);

      expect(info.calledOnce).to.equal(true);
    });

    it(`writes no line for ${method} ${routePath} when IS_API_ACCESS_LOG_ENABLED is false`, () => {
      process.env.IS_API_ACCESS_LOG_ENABLED = 'false';

      handle(buildRequest({ method, user: USER_SESSION })).close(routePath);

      expect(info.called).to.equal(false);
    });
  }

  for (const [method, url] of [
    ['GET', '/v1/health-check'],
    ['HEAD', '/v1/health-check'],
    ['GET', '/api/v1/health-check/?probe=uptime'],
  ]) {
    it(`leaves the health check ${method} ${url} alone`, () => {
      handle(buildRequest({ method, url })).close('/v1/health-check');

      expect(info.called).to.equal(false);
      expect(addCustomAttributes.called).to.equal(false);
    });
  }

  for (const [method, routePath] of [
    ['POST', '/v1/bridge/novu'],
    ['GET', '/v1/bridge/novu'],
    ['POST', '/api/v1/bridge/novu'],
    ['POST', '/v1/novu/bridge'],
  ]) {
    it(`writes no line for the internal bridge ${method} ${routePath}`, () => {
      handle(buildRequest({ method, url: `${routePath}?action=execute` })).close(routePath);

      expect(info.called).to.equal(false);
    });
  }

  describe('GET /v1/internal/subscriber-tokens-requirement', () => {
    const routePath = '/v1/internal/subscriber-tokens-requirement';

    for (const path of [routePath, `/api${routePath}`]) {
      it(`writes no line for a successful call to ${path}`, () => {
        handle(buildRequest({ url: path })).close(path);

        expect(info.called).to.equal(false);
      });
    }

    for (const statusCode of [401, 500]) {
      it(`writes a line for a ${statusCode}`, () => {
        handle(buildRequest({ url: routePath })).close(routePath, statusCode);

        expect(info.calledOnce).to.equal(true);
      });
    }

    it('writes a line when the caller hung up', () => {
      handle(buildRequest({ url: routePath }), buildResponse({ writableEnded: false })).close(routePath);

      expect(info.calledOnce).to.equal(true);
    });
  });

  it('writes a line for a POST to the health-check path, which no route answers', () => {
    handle(buildRequest({ method: 'POST', url: '/v1/health-check' })).close(undefined, 404);

    expect(info.calledOnce).to.equal(true);
  });

  for (const value of ['false', 'f', 'no', 'off', '0']) {
    it(`writes no line when IS_API_ACCESS_LOG_ENABLED is ${value}`, () => {
      process.env.IS_API_ACCESS_LOG_ENABLED = value;

      handle(buildRequest({ user: USER_SESSION })).close('/v1/environments');

      expect(info.called).to.equal(false);
    });
  }

  it('writes a line when IS_API_ACCESS_LOG_ENABLED is true', () => {
    process.env.IS_API_ACCESS_LOG_ENABLED = 'true';

    handle(buildRequest({ user: USER_SESSION })).close('/v1/environments');

    expect(info.calledOnce).to.equal(true);
  });

  it('adds the caller to the New Relic transaction of a request without a line, whatever the flag says', () => {
    process.env.IS_API_ACCESS_LOG_ENABLED = 'false';

    handle(
      buildRequest({
        headers: { authorization: `ApiKey ${API_KEY}`, 'cf-connecting-ip': '203.0.113.7', 'cf-ipcountry': 'DE' },
      })
    ).close('/v1/events/trigger');

    expect(
      addCustomAttributes.calledOnceWithExactly({ clientIp: '203.0.113.7', country: 'DE', apiKeyLast4: 'c4f2' })
    ).to.equal(true);
  });

  it('adds only what it knows to the New Relic transaction', () => {
    handle(buildRequest());

    expect(addCustomAttributes.calledOnceWithExactly({ clientIp: '10.0.0.5' })).to.equal(true);
  });

  it('survives a logger that throws', () => {
    info.throws(new Error('logger down'));

    expect(() => handle(buildRequest({ user: USER_SESSION })).close('/v1/environments')).not.to.throw();
  });
});

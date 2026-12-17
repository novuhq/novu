import { createSensitiveFieldMatcher } from '@novu/shared';
import { expect } from 'chai';
import type { RequestWithReqId } from '../middleware/request-id.middleware';
import { buildApiKeyRequestLog, buildErrorLog, buildLog } from './mappers';

const user = { _id: 'user-id', organizationId: 'org-id', environmentId: 'env-id', scheme: 'ApiKey' } as never;

const req = {
  _nvRequestId: 'req_1',
  method: 'POST',
  path: '/v1/topics',
  originalUrl: '/v1/topics',
  hostname: 'api.novu.co',
  route: { path: '/v1/topics' },
  headers: {},
  socket: { remoteAddress: '10.0.0.5' },
} as unknown as RequestWithReqId;

describe('buildApiKeyRequestLog', () => {
  it('keeps the first items of an array message over 2 KB, as an array', () => {
    const message = Array.from({ length: 100 }, (_, index) => `topic key ${index} is not valid`);
    const errorDto = { statusCode: 400, timestamp: '2026-12-06T00:00:00.000Z', path: '/v1/topics', message };
    const row = buildApiKeyRequestLog(req, 400, user, { startedAt: Date.now(), duration: 1 }, errorDto);
    const stored = JSON.parse(row?.response_body ?? '');

    expect(row?.response_body.length).to.be.at.most(2048);
    expect(stored.message).to.be.an('array');
    expect(stored.message[0]).to.equal('topic key 0 is not valid');
    expect(stored.message.length).to.be.within(1, 99);
  });

  it('caps the stored error body at 2 KB of bytes, not characters, for a non-ASCII message', () => {
    const message = `Topic name ${'€'.repeat(1500)} is too long`;
    const errorDto = { statusCode: 400, timestamp: '2026-12-06T00:00:00.000Z', path: '/v1/topics', message };
    const row = buildApiKeyRequestLog(req, 400, user, { startedAt: Date.now(), duration: 1 }, errorDto);
    const body = row?.response_body ?? '';

    expect(Buffer.byteLength(body)).to.be.at.most(2048);
    expect(JSON.parse(body).message).to.match(/^Topic name €+…$/);
  });

  it('stores a matching route parameter as [filtered] and keeps [filtered] as the only message of a matching field', () => {
    const matcher = createSensitiveFieldMatcher(['token']);
    const inviteReq = {
      ...req,
      path: '/v1/invites/abc123/accept',
      originalUrl: '/v1/invites/abc123/accept?source=email',
      route: { path: '/v1/invites/:inviteToken/accept' },
    } as unknown as RequestWithReqId;
    const errorDto = {
      statusCode: 422,
      timestamp: '2026-12-16T00:00:00.000Z',
      path: '/v1/invites/abc123/accept?source=email',
      message: 'Validation Error',
      errors: { resetToken: { messages: ['resetToken must be a string'], value: 42 } },
    };
    const row = buildApiKeyRequestLog(inviteReq, 422, user, { startedAt: Date.now(), duration: 1 }, errorDto, matcher);

    expect(row?.url).to.equal('/v1/invites/[filtered]/accept');
    expect(row?.path).to.equal('/v1/invites/[filtered]/accept');
    expect(JSON.parse(row?.response_body ?? '')).to.deep.equal({
      statusCode: 422,
      message: 'Validation Error',
      path: '/v1/invites/[filtered]/accept',
      errors: { resetToken: { messages: ['[filtered]'] } },
    });
  });

  it("stores [filtered] wherever the error quotes a matching route parameter's value", () => {
    const matcher = createSensitiveFieldMatcher(['subscriberId']);
    const subscriberReq = {
      ...req,
      method: 'GET',
      path: '/v2/subscribers/ada-42',
      originalUrl: '/v2/subscribers/ada-42?page=2',
      route: { path: '/v2/subscribers/:subscriberId' },
      params: { subscriberId: 'ada-42' },
    } as unknown as RequestWithReqId;
    const errorDto = {
      statusCode: 404,
      timestamp: '2026-12-16T00:00:00.000Z',
      path: '/v2/subscribers/ada-42?page=2',
      message: "Subscriber 'ada-42' was not found on page 2",
    };
    const row = buildApiKeyRequestLog(
      subscriberReq,
      404,
      user,
      { startedAt: Date.now(), duration: 1 },
      errorDto,
      matcher
    );

    expect(row?.response_body).not.to.include('ada-42');
    expect(JSON.parse(row?.response_body ?? '').message).to.equal("Subscriber '[filtered]' was not found on page 2");
  });

  it("keeps an error's own status and error id when a word matches their names", () => {
    const matcher = createSensitiveFieldMatcher(['code', 'id']);
    const errorDto = { statusCode: 500, timestamp: '2026-12-16T00:00:00.000Z', path: '/v1/topics', errorId: 'err-1' };
    const row = buildApiKeyRequestLog(req, 500, user, { startedAt: Date.now(), duration: 1 }, errorDto, matcher);

    expect(JSON.parse(row?.response_body ?? '')).to.deep.equal({
      statusCode: 500,
      message: 'Internal Server Error',
      errorId: 'err-1',
    });
  });
});

describe('buildLog', () => {
  const matcher = createSensitiveFieldMatcher(['token']);
  const triggerReq = {
    ...req,
    path: '/v1/events/trigger',
    originalUrl: '/v1/events/trigger?token=abc123&page=2',
    route: { path: '/v1/events/trigger' },
    body: { name: 'welcome', transactionId: 'txn_1' },
  } as unknown as RequestWithReqId;

  it('stores a matching query parameter as [filtered]', () => {
    const row = buildLog(triggerReq, 201, { data: {} }, user, 5, matcher);

    expect(row?.url).to.equal('/v1/events/trigger?token=[filtered]&page=2');
  });

  it('stores matching keys of the request and response bodies as [filtered]', () => {
    const body = { name: 'welcome', payload: { resetToken: 'abc123', name: 'Ada' } };
    const row = buildLog(
      { ...triggerReq, body } as RequestWithReqId,
      201,
      { data: { token: 'def456' } },
      user,
      5,
      matcher
    );

    expect(JSON.parse(row?.request_body ?? '')).to.deep.equal({
      name: 'welcome',
      payload: { resetToken: '[filtered]', name: 'Ada' },
    });
    expect(JSON.parse(row?.response_body ?? '')).to.deep.equal({ data: { token: '[filtered]' } });
  });

  it('filters a request body over 50 KB before cutting it, so the cut text holds no value', () => {
    const body = { payload: { token: 'abc123', notes: 'x'.repeat(60_000) } };
    const row = buildLog({ ...triggerReq, body } as RequestWithReqId, 201, { data: {} }, user, 5, matcher);

    expect(row?.request_body).to.include('"token":"[filtered]"').and.not.include('abc123');
  });

  it('stores a matching route parameter as [filtered] in the path and the URL', () => {
    const inviteReq = {
      ...triggerReq,
      path: '/v1/invites/abc123/accept',
      originalUrl: '/v1/invites/abc123/accept?source=email',
      route: { path: '/v1/invites/:inviteToken/accept' },
    } as unknown as RequestWithReqId;
    const row = buildLog(inviteReq, 201, { data: {} }, user, 5, matcher);

    expect(row?.path).to.equal('/v1/invites/[filtered]/accept');
    expect(row?.url).to.equal('/v1/invites/[filtered]/accept?source=email');
    expect(row?.url_pattern).to.equal('/v1/invites/:inviteToken/accept');
  });
});

describe('buildErrorLog', () => {
  const triggerReq = {
    ...req,
    path: '/v1/events/trigger',
    originalUrl: '/v1/events/trigger?token=abc123&page=2',
    route: { path: '/v1/events/trigger' },
    body: { name: 'welcome', payload: { token: 'abc123' } },
  } as unknown as RequestWithReqId;

  it('filters an error body, including the query string of the path it quotes', () => {
    const errorDto = {
      statusCode: 422,
      timestamp: '2026-12-16T00:00:00.000Z',
      path: '/v1/events/trigger?token=abc123&page=2',
      message: 'Validation Error',
      errors: { payload: { messages: ['payload must be an object'], value: { token: 'abc123' } } },
    };
    const row = buildErrorLog(triggerReq, 422, errorDto, user, createSensitiveFieldMatcher(['token']));
    const stored = JSON.parse(row?.response_body ?? '');

    expect(row?.response_body).not.to.include('abc123');
    expect(row?.request_body).not.to.include('abc123');
    expect(stored.path).to.equal('/v1/events/trigger?token=[filtered]&page=2');
    expect(stored.errors.payload.value).to.deep.equal({ token: '[filtered]' });
  });

  it("stores [filtered] wherever the error quotes a matching query parameter's value", () => {
    const errorDto = {
      statusCode: 400,
      timestamp: '2026-12-16T00:00:00.000Z',
      path: '/v1/events/trigger?token=abc123&page=2',
      message: 'Token abc123 has expired',
    };
    const row = buildErrorLog(triggerReq, 400, errorDto, user, createSensitiveFieldMatcher(['token']));

    expect(row?.response_body).not.to.include('abc123');
    expect(JSON.parse(row?.response_body ?? '').message).to.equal('Token [filtered] has expired');
  });

  it("replaces a value wherever the error quotes it, even URL-encoded, but never in the error's own time or id", () => {
    const codeReq = { ...triggerReq, originalUrl: '/v1/events/trigger?code=12' } as unknown as RequestWithReqId;
    const errorDto = {
      statusCode: 500,
      timestamp: '2026-12-16T00:12:00.000Z',
      path: '/v1/events/trigger?code=12',
      message: 'Code 12 sent to https%3A%2F%2Fnovu.co%2Fverify%2F12 has expired',
      errorId: 'err-12',
    };
    const row = buildErrorLog(codeReq, 500, errorDto, user, createSensitiveFieldMatcher(['code']));

    expect(JSON.parse(row?.response_body ?? '')).to.deep.include({
      timestamp: '2026-12-16T00:12:00.000Z',
      path: '/v1/events/trigger?code=[filtered]',
      message: 'Code [filtered] sent to https%3A%2F%2Fnovu.co%2Fverify%2F[filtered] has expired',
      errorId: 'err-12',
    });
  });

  it('replaces a value the error quotes URL-encoded, though the request hands it over decoded', () => {
    const tokenReq = {
      ...triggerReq,
      originalUrl: '/v1/events/trigger?token=a%2Fb+c',
    } as unknown as RequestWithReqId;
    const errorDto = {
      statusCode: 400,
      timestamp: '2026-12-16T00:00:00.000Z',
      path: '/v1/events/trigger',
      message: 'Token a/b c is invalid, retry at /verify?token=a%2Fb+c or /verify/a%2Fb%20c',
    };
    const row = buildErrorLog(tokenReq, 400, errorDto, user, createSensitiveFieldMatcher(['token']));

    expect(JSON.parse(row?.response_body ?? '').message).to.equal(
      'Token [filtered] is invalid, retry at /verify?token=[filtered] or /verify/[filtered]'
    );
  });

  it('filters the value a payload schema error lists next to the name of its field', () => {
    const errorDto = {
      statusCode: 400,
      timestamp: '2026-12-16T00:00:00.000Z',
      path: '/v1/events/trigger',
      message: 'Payload validation failed: user.token: must be string',
      ctx: {
        type: 'PAYLOAD_VALIDATION_ERROR',
        errors: [
          { field: 'user.token', message: 'must be string', value: 123456, schemaPath: '#/properties/user' },
          { field: 'name', message: 'must be string', value: 42, schemaPath: '#/properties/name' },
        ],
      },
    };
    const row = buildErrorLog(triggerReq, 400, errorDto, user, createSensitiveFieldMatcher(['token']));

    expect(JSON.parse(row?.response_body ?? '').ctx.errors.map((error) => error.value)).to.deep.equal([
      '[filtered]',
      42,
    ]);
  });

  it("keeps an error's own status, time and error id when a word matches their names", () => {
    const errorDto = { statusCode: 500, timestamp: '2026-12-16T00:00:00.000Z', path: '/v1/events/trigger' };
    const row = buildErrorLog(
      triggerReq,
      500,
      { ...errorDto, message: 'Internal server error', errorId: 'err-1' },
      user,
      createSensitiveFieldMatcher(['code', 'id', 'time'])
    );

    expect(JSON.parse(row?.response_body ?? '')).to.deep.include({
      statusCode: 500,
      timestamp: '2026-12-16T00:00:00.000Z',
      errorId: 'err-1',
    });
  });
});

describe('request log rows without a matcher', () => {
  const sensitiveReq = {
    ...req,
    path: '/v1/invites/abc123/accept',
    originalUrl: '/v1/invites/abc123/accept?token=def456',
    route: { path: '/v1/invites/:inviteToken/accept' },
    body: { token: 'ghi789', transactionId: 'txn_1' },
  } as unknown as RequestWithReqId;
  const errorDto = {
    statusCode: 422,
    timestamp: '2026-12-16T00:00:00.000Z',
    path: '/v1/invites/abc123/accept?token=def456',
    message: 'Validation Error',
    errors: { token: { messages: ['token must be a string'], value: 'ghi789' } },
  };

  it('keeps the URL, path and bodies of a @LogAnalytics row as sent', () => {
    const data = { data: { token: 'jkl012' } };

    expect(buildLog(sensitiveReq, 201, data, user, 5)).to.deep.include({
      url: '/v1/invites/abc123/accept?token=def456',
      path: '/v1/invites/abc123/accept',
      transaction_id: 'txn_1',
      request_body: JSON.stringify(sensitiveReq.body),
      response_body: JSON.stringify(data),
    });
    expect(buildErrorLog(sensitiveReq, 422, errorDto, user)).to.deep.include({
      url: '/v1/invites/abc123/accept?token=def456',
      response_body: JSON.stringify(errorDto),
    });
  });

  it('keeps the URL, path and error body of an API key row as before', () => {
    const row = buildApiKeyRequestLog(sensitiveReq, 422, user, { startedAt: Date.now(), duration: 1 }, errorDto);

    expect(row).to.deep.include({
      url: '/v1/invites/abc123/accept',
      path: '/v1/invites/abc123/accept',
      request_body: '',
      response_body: JSON.stringify({
        statusCode: 422,
        message: 'Validation Error',
        path: '/v1/invites/abc123/accept',
        errors: { token: { messages: ['token must be a string'] } },
      }),
    });
  });
});

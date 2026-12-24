import {
  buildRedactionPolicy,
  type RedactionPolicy,
  RequestLogSourceEnum,
  UNRESTRICTED_POLICY,
} from '@novu/application-generic';
import { type DataPrivacySettings, FILTERED_VALUE, HIDDEN_VALUE, resolveDataPrivacySettings } from '@novu/shared';
import { expect } from 'chai';
import { GetRequestResponseDto } from './get-request.response.dto';
import { GetRequestResponseDtoRedactor } from './get-request.response.dto.redactor';
import { RequestLogResponseDto } from './get-requests.response.dto';
import { GetRequestsResponseDtoRedactor, RequestLogResponseDtoRedactor } from './get-requests.response.dto.redactor';

const H = HIDDEN_VALUE;

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  return buildRedactionPolicy(
    resolveDataPrivacySettings({ hide: { enabled: true, ...hide }, sensitiveFields: ['otp', 'password'] })
  );
}

/** The four combinations of the Hide options a request log is checked against, and Message content alone. */
const SUBSCRIBER_ONLY = hiding({ payload: 'off', messageContent: false, subscriber: true });
const PAYLOADS_ALL_ONLY = hiding({ payload: 'all', messageContent: false, subscriber: false });
const SENSITIVE_ONLY = hiding({ payload: 'sensitive', messageContent: false, subscriber: false });
const SUBSCRIBER_AND_SENSITIVE = hiding({ payload: 'sensitive', messageContent: false, subscriber: true });
const MESSAGE_CONTENT_ONLY = hiding({ payload: 'off', messageContent: true, subscriber: false });

const TRIGGER_BODY = {
  name: 'welcome',
  to: { subscriberId: 'sub-1', email: 'jane@acme.com', firstName: 'Jane', locale: 'en', data: { plan: 'pro' } },
  payload: { otp: '1234', orderId: 'A-1' },
  overrides: { email: { subject: 'Hi Jane' } },
  transactionId: 'txn-1',
  actor: 'actor-1',
  tenant: 'acme',
  context: { app: 'jira' },
  bridgeUrl: 'https://bridge.acme.com',
};

const SUBSCRIBER_HIDDEN = {
  ...TRIGGER_BODY.to,
  email: H,
  firstName: H,
  data: { plan: H },
};

const ERROR_BODY = {
  statusCode: 422,
  message: 'jane@acme.com is not valid',
  path: '/v1/events/trigger',
  errors: { 'payload.otp': { messages: ['otp must be a string'] }, 'to.email': { messages: ['email must be valid'] } },
};

function requestLog(fields: Partial<RequestLogResponseDto> = {}): RequestLogResponseDto {
  return {
    id: 'req-1',
    createdAt: '2026-12-16T10:00:00.000Z',
    url: '/v1/events/trigger',
    urlPattern: '/v1/events/trigger',
    method: 'POST',
    statusCode: 201,
    path: '/v1/events/trigger',
    hostname: 'api.novu.co',
    transactionId: 'txn-1',
    apiKeyLast4: 'abcd',
    ip: '127.0.0.1',
    userAgent: 'node',
    requestBody: JSON.stringify(TRIGGER_BODY),
    // The API answers inside `{ data }`, and the log stores the answer as sent.
    responseBody: JSON.stringify({ data: { acknowledged: true, status: 'processed', transactionId: 'txn-1' } }),
    userId: 'user-1',
    organizationId: 'organization-1',
    environmentId: 'environment-1',
    authType: 'ApiKey',
    durationMs: 12,
    source: RequestLogSourceEnum.HTTP,
    ...fields,
  };
}

function redactBody(body: unknown, policy: RedactionPolicy): unknown {
  const redacted = RequestLogResponseDtoRedactor.redact(requestLog({ requestBody: JSON.stringify(body) }), policy);

  return JSON.parse(redacted.requestBody);
}

describe('RequestLogResponseDtoRedactor', () => {
  describe('a trigger body', () => {
    it('with Subscriber details only, hides the details of the recipient, keeping its ID, locale and the rest', () => {
      expect(redactBody(TRIGGER_BODY, SUBSCRIBER_ONLY)).to.deep.equal({
        ...TRIGGER_BODY,
        to: SUBSCRIBER_HIDDEN,
        bridgeUrl: H,
      });
    });

    it('with payloads on "All fields" only, hides every value of the payload and overrides, keeping their keys', () => {
      expect(redactBody(TRIGGER_BODY, PAYLOADS_ALL_ONLY)).to.deep.equal({
        ...TRIGGER_BODY,
        payload: { otp: H, orderId: H },
        overrides: { email: { subject: H } },
        bridgeUrl: H,
      });
    });

    it('with "Sensitive fields only", hides only the payload keys that match the word list', () => {
      expect(redactBody(TRIGGER_BODY, SENSITIVE_ONLY)).to.deep.equal({
        ...TRIGGER_BODY,
        payload: { otp: H, orderId: 'A-1' },
        bridgeUrl: H,
      });
    });

    it('with Subscriber details and "Sensitive fields only", hides both', () => {
      expect(redactBody(TRIGGER_BODY, SUBSCRIBER_AND_SENSITIVE)).to.deep.equal({
        ...TRIGGER_BODY,
        to: SUBSCRIBER_HIDDEN,
        payload: { otp: H, orderId: 'A-1' },
        bridgeUrl: H,
      });
    });

    it('stays as stored while neither Payloads nor Subscriber details hides anything', () => {
      const log = requestLog();

      expect(RequestLogResponseDtoRedactor.redact(log, MESSAGE_CONTENT_ONLY)).to.deep.equal(log);
    });

    it('keeps subscriber IDs and topics among several recipients, and hides an actor given with its details', () => {
      const body = {
        name: 'welcome',
        to: [
          'sub-1',
          { subscriberId: 'sub-2', phone: '+15551234567' },
          { type: 'Topic', topicKey: 'news', exclude: ['sub-3'] },
        ],
        actor: { subscriberId: 'actor-1', lastName: 'Doe', avatar: 'https://cdn.acme.com/a.png' },
      };

      expect(redactBody(body, SUBSCRIBER_ONLY)).to.deep.equal({
        name: 'welcome',
        to: ['sub-1', { subscriberId: 'sub-2', phone: H }, { type: 'Topic', topicKey: 'news', exclude: ['sub-3'] }],
        actor: { subscriberId: 'actor-1', lastName: H, avatar: H },
      });
    });

    it("hides a key it doesn't know inside a recipient, and a subscriber's credentials", () => {
      const body = {
        to: {
          type: 'Subscriber',
          subscriberId: 'sub-1',
          nickname: 'JJ',
          channels: [{ providerId: 'fcm', credentials: { deviceTokens: ['token-1'] } }],
        },
      };

      expect(redactBody(body, SUBSCRIBER_ONLY)).to.deep.equal({
        to: {
          type: 'Subscriber',
          subscriberId: 'sub-1',
          nickname: H,
          channels: [{ providerId: H, credentials: { deviceTokens: [H] } }],
        },
      });
    });

    it('hides a key named redaction inside the body or a recipient, which only a response item carries as its note', () => {
      const body = { name: 'welcome', to: { subscriberId: 'sub-1', redaction: { email: 'jane@acme.com' } } };

      expect(redactBody({ ...body, redaction: { otp: '1234' } }, SUBSCRIBER_ONLY)).to.deep.equal({
        name: 'welcome',
        to: { subscriberId: 'sub-1', redaction: { email: H } },
        redaction: { otp: H },
      });
    });

    it('hides step controls as a payload, and a key of the body it does not know whole', () => {
      const body = {
        name: 'welcome',
        controls: { steps: { email: { otp: '1', subject: 'Hi' } } },
        debug: { on: true },
      };

      expect(redactBody(body, SENSITIVE_ONLY)).to.deep.equal({
        name: 'welcome',
        controls: { steps: { email: { otp: H, subject: 'Hi' } } },
        debug: { on: H },
      });
    });
  });

  it('redacts each event of a bulk trigger body as a trigger body', () => {
    const body = { events: [TRIGGER_BODY, { ...TRIGGER_BODY, to: 'sub-9' }] };

    expect(redactBody(body, SUBSCRIBER_ONLY)).to.deep.equal({
      events: [
        { ...TRIGGER_BODY, to: SUBSCRIBER_HIDDEN, bridgeUrl: H },
        { ...TRIGGER_BODY, to: 'sub-9', bridgeUrl: H },
      ],
    });
  });

  it('redacts a broadcast body, which names no recipients', () => {
    const body = { name: 'news', payload: { password: 'p', city: 'Rome' }, transactionId: 'txn-2' };

    expect(redactBody(body, SENSITIVE_ONLY)).to.deep.equal({
      name: 'news',
      payload: { password: H, city: 'Rome' },
      transactionId: 'txn-2',
    });
  });

  it("hides whole a body that doesn't parse or isn't an object, and keeps an empty one", () => {
    const truncated = `${JSON.stringify(TRIGGER_BODY).slice(0, 40)}...`;

    expect(
      RequestLogResponseDtoRedactor.redact(requestLog({ requestBody: truncated }), SUBSCRIBER_ONLY).requestBody
    ).to.equal(H);
    expect(
      RequestLogResponseDtoRedactor.redact(requestLog({ requestBody: '["a"]' }), SUBSCRIBER_ONLY).requestBody
    ).to.equal(H);
    expect(RequestLogResponseDtoRedactor.redact(requestLog({ requestBody: '' }), SUBSCRIBER_ONLY).requestBody).to.equal(
      ''
    );
  });

  describe('the response body', () => {
    const BULK_RESPONSE = {
      data: [
        { acknowledged: true, status: 'processed', transactionId: 'txn-1' },
        {
          acknowledged: true,
          status: 'error',
          error: ['Bridge request to https://bridge.acme.com?token=secret failed'],
          transactionId: 'txn-2',
        },
      ],
    };

    it("keeps the trigger's own response, and a bulk trigger's list of them without errors, whatever is hidden", () => {
      const bulk = JSON.stringify({
        data: [BULK_RESPONSE.data[0], { ...BULK_RESPONSE.data[0], transactionId: 'txn-2' }],
      });

      for (const policy of [SUBSCRIBER_ONLY, PAYLOADS_ALL_ONLY, SUBSCRIBER_AND_SENSITIVE]) {
        expect(RequestLogResponseDtoRedactor.redact(requestLog(), policy).responseBody).to.equal(
          requestLog().responseBody
        );
        expect(RequestLogResponseDtoRedactor.redact(requestLog({ responseBody: bulk }), policy).responseBody).to.equal(
          bulk
        );
      }
    });

    it("hides a failed event's errors as an error body's, keeping its status and IDs", () => {
      const responseBody = JSON.stringify(BULK_RESPONSE);

      for (const policy of [SUBSCRIBER_ONLY, PAYLOADS_ALL_ONLY, SUBSCRIBER_AND_SENSITIVE]) {
        const redacted = RequestLogResponseDtoRedactor.redact(requestLog({ responseBody }), policy);

        expect(JSON.parse(redacted.responseBody)).to.deep.equal({
          data: [BULK_RESPONSE.data[0], { ...BULK_RESPONSE.data[1], error: [H] }],
        });
      }

      for (const policy of [SENSITIVE_ONLY, MESSAGE_CONTENT_ONLY]) {
        expect(RequestLogResponseDtoRedactor.redact(requestLog({ responseBody }), policy).responseBody).to.equal(
          responseBody
        );
      }
    });

    it('treats a body shaped like no trigger response the API sends as an error body', () => {
      const unwrapped = JSON.stringify({ acknowledged: true, status: 'processed' });
      const withJobData = JSON.stringify({ data: { acknowledged: true, status: 'processed', jobData: { otp: '1' } } });

      for (const responseBody of [unwrapped, withJobData]) {
        const redacted = RequestLogResponseDtoRedactor.redact(requestLog({ responseBody }), SUBSCRIBER_ONLY);

        expect(redacted.responseBody).to.not.equal(responseBody);
        expect(redacted.redaction?.wholeBlocks).to.include('responseBody');
      }
    });

    it('hides every value of an error body with Subscriber details or payloads on "All fields"', () => {
      const allHidden = {
        statusCode: H,
        message: H,
        path: H,
        errors: { 'payload.otp': { messages: [H] }, 'to.email': { messages: [H] } },
      };

      for (const policy of [SUBSCRIBER_ONLY, PAYLOADS_ALL_ONLY, SUBSCRIBER_AND_SENSITIVE]) {
        const redacted = RequestLogResponseDtoRedactor.redact(
          requestLog({ statusCode: 422, responseBody: JSON.stringify(ERROR_BODY) }),
          policy
        );

        expect(JSON.parse(redacted.responseBody)).to.deep.equal(allHidden);
      }
    });

    it('hides only the keys of an error body that match the word list with "Sensitive fields only"', () => {
      const redacted = RequestLogResponseDtoRedactor.redact(
        requestLog({ statusCode: 422, responseBody: JSON.stringify(ERROR_BODY) }),
        SENSITIVE_ONLY
      );

      expect(JSON.parse(redacted.responseBody)).to.deep.equal({
        ...ERROR_BODY,
        errors: { ...ERROR_BODY.errors, 'payload.otp': { messages: [H] } },
      });
    });

    it('reads the word list from the bodies’ own keys, so a word such as "body" hides only matching keys', () => {
      const policy = buildRedactionPolicy(
        resolveDataPrivacySettings({
          hide: { enabled: true, payload: 'sensitive', messageContent: false, subscriber: false },
          sensitiveFields: ['otp', 'body'],
        })
      );
      const redacted = RequestLogResponseDtoRedactor.redact(
        requestLog({ statusCode: 422, responseBody: JSON.stringify(ERROR_BODY) }),
        policy
      );

      expect(JSON.parse(redacted.requestBody).payload).to.deep.equal({ otp: H, orderId: 'A-1' });
      expect(JSON.parse(redacted.responseBody)).to.deep.equal({
        ...ERROR_BODY,
        errors: { ...ERROR_BODY.errors, 'payload.otp': { messages: [H] } },
      });
    });

    it('keeps an error body while neither Payloads nor Subscriber details is checked', () => {
      const log = requestLog({ statusCode: 422, responseBody: JSON.stringify(ERROR_BODY) });

      expect(RequestLogResponseDtoRedactor.redact(log, MESSAGE_CONTENT_ONLY).responseBody).to.equal(log.responseBody);
    });
  });

  describe("a rejected trigger's error", () => {
    const PAYLOAD = { orderId: 42, customer: { name: 'Jane', password: 'p-1' } };
    const REJECTED_BODY = {
      statusCode: 400,
      timestamp: '2026-12-24T10:00:00.000Z',
      path: '/v1/events/trigger?otp=1234&page=2',
      message: 'Payload validation failed: otpCode: must be string',
      ctx: {
        errors: [
          { field: 'otpCode', message: 'must be string', value: 1234, schemaPath: '#/properties/otpCode/type' },
          { field: 'customer.password', message: 'must match pattern', value: 'p-1', schemaPath: '#/pattern' },
          { field: 'orderId', message: 'must be string', value: 42, schemaPath: '#/properties/orderId/type' },
          { field: 'root.otpCode', message: 'must have required property', value: PAYLOAD, schemaPath: '#/required' },
          { field: 'customer', message: 'must be string', value: PAYLOAD.customer, schemaPath: '#/type' },
        ],
        schema: { type: 'object', required: ['otpCode'] },
        type: 'PAYLOAD_VALIDATION_ERROR',
      },
    };
    const [OTP_ERROR, PASSWORD_ERROR, ORDER_ERROR, MISSING_OTP_ERROR, CUSTOMER_ERROR] = REJECTED_BODY.ctx.errors;

    function redactError(body: unknown, policy: RedactionPolicy) {
      const redacted = RequestLogResponseDtoRedactor.redact(
        requestLog({ requestBody: '', statusCode: 400, responseBody: JSON.stringify(body) }),
        policy
      );

      return { body: JSON.parse(redacted.responseBody), note: redacted.redaction };
    }

    function withErrors(errors: unknown[]) {
      return { ...REJECTED_BODY, path: '/v1/events/trigger', ctx: { errors } };
    }

    it('with "Sensitive fields only", hides the value of a field that matches the word list, and the matching query values', () => {
      const { body, note } = redactError(REJECTED_BODY, SENSITIVE_ONLY);

      expect(body).to.deep.equal({
        ...REJECTED_BODY,
        path: `/v1/events/trigger?otp=${H}&page=2`,
        ctx: {
          ...REJECTED_BODY.ctx,
          errors: [
            { ...OTP_ERROR, value: H },
            { ...PASSWORD_ERROR, value: H },
            ORDER_ERROR,
            { ...MISSING_OTP_ERROR, value: { orderId: H, customer: { name: H, password: H } } },
            { ...CUSTOMER_ERROR, value: { name: 'Jane', password: H } },
          ],
        },
      });
      expect(note).to.deep.equal({
        hidden: [
          'responseBody.path',
          'responseBody.ctx.errors.0.value',
          'responseBody.ctx.errors.1.value',
          'responseBody.ctx.errors.3.value.orderId',
          'responseBody.ctx.errors.4.value.password',
        ],
        wholeBlocks: ['responseBody.ctx.errors.3.value.customer'],
        filtered: [],
      });
    });

    it('notes the same values under the request when one request is read', () => {
      const responseBody = JSON.stringify(withErrors([OTP_ERROR, ORDER_ERROR]));
      const redacted = GetRequestResponseDtoRedactor.redact(
        { request: requestLog({ requestBody: '', responseBody }), traces: [] },
        SENSITIVE_ONLY
      );

      expect(JSON.parse(redacted.request.responseBody).ctx.errors).to.deep.equal([
        { ...OTP_ERROR, value: H },
        ORDER_ERROR,
      ]);
      expect(redacted.redaction?.hidden).to.deep.equal(['request.responseBody.ctx.errors.0.value']);
    });

    it('hides an array, and a value Filter already replaced, of a field that matches', () => {
      const { body } = redactError(
        withErrors([
          { ...OTP_ERROR, value: ['1234', { code: 5678 }] },
          { ...OTP_ERROR, value: FILTERED_VALUE },
          { ...OTP_ERROR, value: null },
        ]),
        SENSITIVE_ONLY
      );

      expect(body.ctx.errors.map((error: { value: unknown }) => error.value)).to.deep.equal([
        [H, { code: H }],
        H,
        null,
      ]);
    });

    it('reads an error whose status code is a string', () => {
      const { body } = redactError({ ...REJECTED_BODY, statusCode: '400' }, SENSITIVE_ONLY);

      expect(body.statusCode).to.equal('400');
      expect(body.path).to.equal(`/v1/events/trigger?otp=${H}&page=2`);
      expect(body.ctx.errors[0].value).to.equal(H);
    });

    it('keeps the errors of a context that names no field, hiding only the keys that match', () => {
      const zodErrors = [
        { message: 'Required', path: ['payload', 'otp'] },
        { message: 'Invalid', otp: '1234' },
      ];
      const { body } = redactError(withErrors(zodErrors), SENSITIVE_ONLY);

      expect(body.ctx.errors).to.deep.equal([zodErrors[0], { ...zodErrors[1], otp: H }]);
    });

    it("hides an error's own keys that match the word list, as in the rest of the body", () => {
      const policy = buildRedactionPolicy(
        resolveDataPrivacySettings({
          hide: { enabled: true, payload: 'sensitive', messageContent: false, subscriber: false },
          sensitiveFields: ['message', 'schemaPath', 'path'],
        })
      );
      const { body } = redactError(withErrors([ORDER_ERROR]), policy);

      expect(body.message).to.equal(H);
      expect(body.path).to.equal(H);
      expect(body.ctx.errors).to.deep.equal([{ ...ORDER_ERROR, message: H, schemaPath: H }]);
    });

    it('hides the whole body, path included, with Subscriber details or payloads on "All fields"', () => {
      for (const policy of [SUBSCRIBER_ONLY, PAYLOADS_ALL_ONLY, SUBSCRIBER_AND_SENSITIVE]) {
        const { body, note } = redactError(REJECTED_BODY, policy);

        expect(body).to.deep.equal({
          statusCode: H,
          timestamp: H,
          path: H,
          message: H,
          ctx: {
            errors: [
              { field: H, message: H, value: H, schemaPath: H },
              { field: H, message: H, value: H, schemaPath: H },
              { field: H, message: H, value: H, schemaPath: H },
              { field: H, message: H, value: { orderId: H, customer: { name: H, password: H } }, schemaPath: H },
              { field: H, message: H, value: { name: H, password: H }, schemaPath: H },
            ],
            schema: { type: H, required: [H] },
            type: H,
          },
        });
        expect(note).to.deep.equal({ hidden: [], wholeBlocks: ['responseBody'], filtered: [] });
      }
    });

    it('stays as stored while neither Payloads nor Subscriber details hides anything', () => {
      const { body, note } = redactError(REJECTED_BODY, MESSAGE_CONTENT_ONLY);

      expect(body).to.deep.equal(REJECTED_BODY);
      expect(note).to.equal(undefined);
    });
  });

  describe('the URL', () => {
    const url = '/v1/subscribers?email=jane%40acme.com&otp=1234&limit=10&jane%40acme.com&otp&empty=';

    it('hides every query value, and every parameter without a value, with Subscriber details or "All fields"', () => {
      for (const policy of [SUBSCRIBER_ONLY, PAYLOADS_ALL_ONLY, SUBSCRIBER_AND_SENSITIVE]) {
        expect(RequestLogResponseDtoRedactor.redact(requestLog({ url }), policy).url).to.equal(
          `/v1/subscribers?email=${H}&otp=${H}&limit=${H}&${H}&${H}&empty=`
        );
      }
    });

    it('hides only the query parameters whose names match the word list with "Sensitive fields only"', () => {
      expect(RequestLogResponseDtoRedactor.redact(requestLog({ url }), SENSITIVE_ONLY).url).to.equal(
        `/v1/subscribers?email=jane%40acme.com&otp=${H}&limit=10&jane%40acme.com&${H}&empty=`
      );
    });

    it('keeps a URL without a query, and every query value while neither option hides anything', () => {
      expect(RequestLogResponseDtoRedactor.redact(requestLog(), SUBSCRIBER_ONLY).url).to.equal('/v1/events/trigger');
      expect(RequestLogResponseDtoRedactor.redact(requestLog({ url }), MESSAGE_CONTENT_ONLY).url).to.equal(url);
    });
  });

  it('lists each value it hid inside the bodies in the note, and keeps the path, URL pattern, method, status and timing', () => {
    const log = requestLog({ url: '/v1/events/trigger?email=jane%40acme.com' });

    const redacted = RequestLogResponseDtoRedactor.redact(log, SUBSCRIBER_ONLY);

    expect(redacted).to.deep.include({
      path: log.path,
      urlPattern: log.urlPattern,
      method: log.method,
      statusCode: log.statusCode,
      durationMs: log.durationMs,
      createdAt: log.createdAt,
      redaction: {
        hidden: ['url', 'requestBody.to.email', 'requestBody.to.firstName', 'requestBody.bridgeUrl'],
        wholeBlocks: ['requestBody.to.data'],
        filtered: [],
      },
    });
  });

  it("hides an inbound mail's metadata whole with Subscriber details or Message content, not with Payloads alone", () => {
    const metadata = JSON.stringify({ subject: 'Re: your order', from: ['jane@acme.com'], to: ['support@acme.com'] });
    const log = requestLog({ source: RequestLogSourceEnum.INBOUND_EMAIL, requestBody: metadata, responseBody: '' });
    const allHidden = { subject: H, from: [H], to: [H] };

    expect(JSON.parse(RequestLogResponseDtoRedactor.redact(log, SUBSCRIBER_ONLY).requestBody)).to.deep.equal(allHidden);
    expect(JSON.parse(RequestLogResponseDtoRedactor.redact(log, MESSAGE_CONTENT_ONLY).requestBody)).to.deep.equal(
      allHidden
    );
    expect(RequestLogResponseDtoRedactor.redact(log, PAYLOADS_ALL_ONLY).requestBody).to.equal(metadata);
  });

  it('hides the bodies and query values whole under a policy that names no mode, rather than show them', () => {
    const noModes = { ...SUBSCRIBER_ONLY, modes: {} } as RedactionPolicy;
    const log = requestLog({ url: '/v1/events/trigger?limit=10', responseBody: JSON.stringify(ERROR_BODY) });

    const redacted = RequestLogResponseDtoRedactor.redact(log, noModes);

    expect(JSON.parse(redacted.requestBody)).to.deep.include({
      payload: { otp: H, orderId: H },
      to: SUBSCRIBER_HIDDEN,
    });
    expect(JSON.parse(redacted.responseBody)).to.deep.include({ statusCode: H, message: H });
    expect(redacted.url).to.equal(`/v1/events/trigger?limit=${H}`);
    expect(
      RequestLogResponseDtoRedactor.redact(
        requestLog({ source: RequestLogSourceEnum.INBOUND_EMAIL, requestBody: '{"subject":"Hi"}' }),
        noModes
      ).requestBody
    ).to.equal(JSON.stringify({ subject: H }));
  });

  it('returns the log itself to an unrestricted caller', () => {
    const log = requestLog({ responseBody: JSON.stringify(ERROR_BODY) });

    expect(RequestLogResponseDtoRedactor.redact(log, UNRESTRICTED_POLICY)).to.equal(log);
  });
});

describe('GetRequestsResponseDtoRedactor', () => {
  it('notes each log of the page, and keeps the page fields', () => {
    const redacted = GetRequestsResponseDtoRedactor.redact(
      { data: [requestLog(), requestLog({ requestBody: '' })], total: 2, pageSize: 10, page: 0 },
      SUBSCRIBER_ONLY
    );

    expect(redacted).to.deep.include({ total: 2, pageSize: 10, page: 0 });
    expect(redacted.data.map((log) => log.redaction?.hidden)).to.deep.equal([
      ['requestBody.to.email', 'requestBody.to.firstName', 'requestBody.bridgeUrl'],
      undefined,
    ]);
  });
});

describe('GetRequestResponseDtoRedactor', () => {
  const traces = [{ rawData: JSON.stringify({ otp: '1234', step: 'email' }) }, { rawData: '' }].map((trace, index) => ({
    id: `trace-${index}`,
    createdAt: '2026-12-16T10:00:00.000Z',
    eventType: 'request_received',
    title: 'Request received',
    message: null,
    status: 'success',
    entityType: 'request',
    entityId: 'req-1',
    organizationId: 'organization-1',
    environmentId: 'environment-1',
    userId: 'user-1',
    externalSubscriberId: 'sub-1',
    subscriberId: 'subscriber-1',
    ...trace,
  }));

  it("hides each trace's raw data as step data, keeps an empty one, and notes the request and its traces", () => {
    const response: GetRequestResponseDto = { request: requestLog(), traces };

    const redacted = GetRequestResponseDtoRedactor.redact(response, PAYLOADS_ALL_ONLY);

    expect(JSON.parse(redacted.traces[0].rawData as string)).to.deep.equal({ otp: H, step: H });
    expect(redacted.traces[1]).to.deep.equal(traces[1]);
    expect(redacted.redaction).to.deep.equal({
      hidden: ['request.requestBody.bridgeUrl'],
      wholeBlocks: ['request.requestBody.payload', 'request.requestBody.overrides', 'traces.0.rawData'],
      filtered: [],
    });
  });

  it('hides raw data as one block with Subscriber details while Payloads shows, as it can hold the recipients', () => {
    const invalidRecipients = {
      ...traces[0],
      rawData: JSON.stringify({ invalidRecipients: [{ subscriberId: 'sub-2', email: 'jane@acme.com' }] }),
    };

    const redacted = GetRequestResponseDtoRedactor.redact(
      { request: requestLog(), traces: [invalidRecipients] },
      SUBSCRIBER_ONLY
    );

    expect(JSON.parse(redacted.traces[0].rawData as string)).to.deep.equal({
      invalidRecipients: [{ subscriberId: H, email: H }],
    });
    expect(redacted.redaction?.wholeBlocks).to.include('traces.0.rawData');
  });

  it('hides only the matching keys of raw data with "Sensitive fields only"', () => {
    const redacted = GetRequestResponseDtoRedactor.redact({ request: requestLog(), traces }, SENSITIVE_ONLY);

    expect(JSON.parse(redacted.traces[0].rawData as string)).to.deep.equal({ otp: H, step: 'email' });
  });

  it("hides the email address and phone number a provider quotes in a trace's title and message", () => {
    const quoting = {
      ...traces[1],
      title: 'Message bounced for jane@acme.com',
      message: "The 'To' number +14155550123 is not a valid phone number.",
    };

    const redacted = GetRequestResponseDtoRedactor.redact(
      { request: requestLog(), traces: [quoting] },
      SUBSCRIBER_ONLY
    );
    const kept = GetRequestResponseDtoRedactor.redact({ request: requestLog(), traces: [quoting] }, PAYLOADS_ALL_ONLY);

    expect(redacted.traces[0]).to.deep.include({
      title: `Message bounced for ${H}`,
      message: `The 'To' number ${H} is not a valid phone number.`,
    });
    expect(redacted.redaction?.hidden).to.include.members(['traces.0.title', 'traces.0.message']);
    expect(kept.traces[0]).to.deep.include({ title: quoting.title, message: quoting.message });
  });
});

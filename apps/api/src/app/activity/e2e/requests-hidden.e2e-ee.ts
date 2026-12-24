import {
  LogRepository,
  type RequestLog,
  RequestLogRepository,
  RequestLogSourceEnum,
  TraceLogRepository,
} from '@novu/application-generic';
import { HIDDEN_SEARCH_MESSAGE, HIDDEN_VALUE } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import {
  apiKeyHeader,
  createSessionWithHide,
  type HideOptions,
  signInAsAuthor,
  useDataPrivacyEnv,
} from '../../../../e2e/data-privacy-hide';
import type { RequestLogResponseDto } from '../dtos/get-requests.response.dto';

const H = HIDDEN_VALUE;

const TRIGGER_PATH = '/v1/events/trigger';
const BULK_PATH = '/v1/events/trigger/bulk';
const BROADCAST_PATH = '/v1/events/trigger/broadcast';
const SUBSCRIBERS_PATH = '/v1/subscribers';

const TRIGGER_URL = `${TRIGGER_PATH}?email=jane%40acme.com&otp=1234`;
const TRIGGER_BODY = {
  name: 'welcome',
  to: { subscriberId: 'sub-1', email: 'jane@acme.com', firstName: 'Jane' },
  payload: { otp: '1234', orderId: 'A-1' },
  transactionId: 'txn-1',
};
const TRIGGER_RESPONSE = { acknowledged: true, status: 'processed', transactionId: 'txn-1' };
const BULK_BODY = {
  events: [TRIGGER_BODY, { name: 'welcome', to: ['sub-2', { subscriberId: 'sub-3', phone: '+15551234567' }] }],
};
const BROADCAST_BODY = { name: 'news', payload: { otp: '1234', city: 'Rome' } };
const ERROR_BODY = {
  statusCode: 422,
  message: 'Validation failed',
  path: SUBSCRIBERS_PATH,
  errors: { 'payload.otp': { messages: ['otp must be a string'] }, email: { messages: ['email must be an email'] } },
};
const RAW = JSON.stringify({ otp: '1234', step: 'request' });

/** A trigger its payload schema rejected: the error lists each invalid field with its value, under the URL called. */
const REJECTED_URL = `${TRIGGER_PATH}?token=tok-1&page=2`;
const REJECTED_PAYLOAD = { orderId: 42, customer: { resetToken: 'reset-1' } };
const REJECTED_ERRORS = [
  { field: 'otpCode', message: 'must be string', value: 1234, schemaPath: '#/properties/otpCode/type' },
  { field: 'customer.resetToken', message: 'must match pattern', value: 'reset-1', schemaPath: '#/pattern' },
  { field: 'orderId', message: 'must be string', value: 42, schemaPath: '#/properties/orderId/type' },
  { field: 'root.otpCode', message: 'must have required property', value: REJECTED_PAYLOAD, schemaPath: '#/required' },
];
const REJECTED_BODY = {
  statusCode: 400,
  path: REJECTED_URL,
  message: 'Payload validation failed',
  ctx: { errors: REJECTED_ERRORS, type: 'PAYLOAD_VALIDATION_ERROR' },
};

/** The rejected trigger's error with every value hidden. */
const ALL_REJECTED_VALUES_HIDDEN = {
  statusCode: H,
  path: H,
  message: H,
  ctx: {
    errors: REJECTED_ERRORS.map(({ value }) => ({
      field: H,
      message: H,
      value: value === REJECTED_PAYLOAD ? { orderId: H, customer: { resetToken: H } } : H,
      schemaPath: H,
    })),
    type: H,
  },
};

/** The same error with only what matches the word list hidden. */
const SENSITIVE_REJECTED_VALUES_HIDDEN = {
  ...REJECTED_BODY,
  path: `${TRIGGER_PATH}?token=${H}&page=2`,
  ctx: {
    ...REJECTED_BODY.ctx,
    errors: [
      { ...REJECTED_ERRORS[0], value: H },
      { ...REJECTED_ERRORS[1], value: H },
      REJECTED_ERRORS[2],
      { ...REJECTED_ERRORS[3], value: { orderId: H, customer: { resetToken: H } } },
    ],
  },
};

/** The trigger's recipient with its details hidden. */
const HIDDEN_RECIPIENT = { subscriberId: 'sub-1', email: H, firstName: H };
const ALL_ERROR_VALUES_HIDDEN = {
  statusCode: H,
  message: H,
  path: H,
  errors: { 'payload.otp': { messages: [H] }, email: { messages: [H] } },
};

type Expected = {
  triggerBody: object;
  /** The trigger log's note: the URL, and each value hidden inside its body. */
  triggerNote: { hidden: string[]; wholeBlocks: string[] };
  triggerUrl: string;
  bulkBody: object;
  broadcastBody: object;
  errorBody: object;
  rejectedBody: object;
};

/** The paths of the trigger recipient's hidden details, inside the request body. */
const HIDDEN_RECIPIENT_PATHS = ['requestBody.to.email', 'requestBody.to.firstName'];

/** The four combinations of the Hide options a request log is checked against, as an Author sees each log. */
const COMBINATIONS: { name: string; hide: HideOptions; expected: Expected }[] = [
  {
    name: 'Subscriber details only',
    hide: { payload: 'off', messageContent: false, subscriber: true },
    expected: {
      triggerBody: { ...TRIGGER_BODY, to: HIDDEN_RECIPIENT },
      triggerNote: { hidden: ['url', ...HIDDEN_RECIPIENT_PATHS], wholeBlocks: [] },
      triggerUrl: `${TRIGGER_PATH}?email=${H}&otp=${H}`,
      bulkBody: {
        events: [
          { ...TRIGGER_BODY, to: HIDDEN_RECIPIENT },
          { name: 'welcome', to: ['sub-2', { subscriberId: 'sub-3', phone: H }] },
        ],
      },
      broadcastBody: BROADCAST_BODY,
      errorBody: ALL_ERROR_VALUES_HIDDEN,
      rejectedBody: ALL_REJECTED_VALUES_HIDDEN,
    },
  },
  {
    name: 'payloads on "All fields" only',
    hide: { payload: 'all', messageContent: false, subscriber: false },
    expected: {
      triggerBody: { ...TRIGGER_BODY, payload: { otp: H, orderId: H } },
      triggerNote: { hidden: ['url'], wholeBlocks: ['requestBody.payload'] },
      triggerUrl: `${TRIGGER_PATH}?email=${H}&otp=${H}`,
      bulkBody: { events: [{ ...TRIGGER_BODY, payload: { otp: H, orderId: H } }, BULK_BODY.events[1]] },
      broadcastBody: { ...BROADCAST_BODY, payload: { otp: H, city: H } },
      errorBody: ALL_ERROR_VALUES_HIDDEN,
      rejectedBody: ALL_REJECTED_VALUES_HIDDEN,
    },
  },
  {
    name: '"Sensitive fields only" only',
    hide: { payload: 'sensitive', messageContent: false, subscriber: false },
    expected: {
      triggerBody: { ...TRIGGER_BODY, payload: { otp: H, orderId: 'A-1' } },
      triggerNote: { hidden: ['url', 'requestBody.payload.otp'], wholeBlocks: [] },
      triggerUrl: `${TRIGGER_PATH}?email=jane%40acme.com&otp=${H}`,
      bulkBody: { events: [{ ...TRIGGER_BODY, payload: { otp: H, orderId: 'A-1' } }, BULK_BODY.events[1]] },
      broadcastBody: { ...BROADCAST_BODY, payload: { otp: H, city: 'Rome' } },
      errorBody: { ...ERROR_BODY, errors: { ...ERROR_BODY.errors, 'payload.otp': { messages: [H] } } },
      rejectedBody: SENSITIVE_REJECTED_VALUES_HIDDEN,
    },
  },
  {
    name: 'Subscriber details and "Sensitive fields only"',
    hide: { payload: 'sensitive', messageContent: false, subscriber: true },
    expected: {
      triggerBody: { ...TRIGGER_BODY, to: HIDDEN_RECIPIENT, payload: { otp: H, orderId: 'A-1' } },
      triggerNote: { hidden: ['url', ...HIDDEN_RECIPIENT_PATHS, 'requestBody.payload.otp'], wholeBlocks: [] },
      triggerUrl: `${TRIGGER_PATH}?email=${H}&otp=${H}`,
      bulkBody: {
        events: [
          { ...TRIGGER_BODY, to: HIDDEN_RECIPIENT, payload: { otp: H, orderId: 'A-1' } },
          { name: 'welcome', to: ['sub-2', { subscriberId: 'sub-3', phone: H }] },
        ],
      },
      broadcastBody: { ...BROADCAST_BODY, payload: { otp: H, city: 'Rome' } },
      errorBody: ALL_ERROR_VALUES_HIDDEN,
      rejectedBody: ALL_REJECTED_VALUES_HIDDEN,
    },
  },
];

/**
 * Hide applies in Production to members who are neither Owners nor Admins, while Data privacy is on. Each test starts in
 * Production with Hide on, signed in as the Owner who turned it on. The request logs a trigger, a bulk trigger, a
 * broadcast and a failed request would write are stored in ClickHouse directly.
 */
describe('Request logs under Hide - /activity/requests #novu-v2', () => {
  useDataPrivacyEnv({ IS_TRACE_LOGS_ENABLED: 'true' });
  let session: UserSession;

  function requestLog(fields: Partial<Omit<RequestLog, 'id' | 'expires_at'>>): Omit<RequestLog, 'id' | 'expires_at'> {
    return {
      user_id: session.user._id,
      environment_id: session.environment._id,
      organization_id: session.organization._id,
      transaction_id: 'txn-1',
      status_code: 201,
      created_at: LogRepository.formatDateTime64(new Date()),
      path: TRIGGER_PATH,
      url: TRIGGER_PATH,
      url_pattern: TRIGGER_PATH,
      hostname: 'api.novu.co',
      method: 'POST',
      ip: '127.0.0.1',
      user_agent: 'node',
      request_body: '',
      response_body: '',
      auth_type: 'ApiKey',
      duration_ms: 42,
      source: RequestLogSourceEnum.HTTP,
      api_key_last4: 'abcd',
      ...fields,
    };
  }

  async function seedRequestLogs() {
    await session.testServer?.getService(RequestLogRepository).createMany(
      [
        requestLog({
          url: TRIGGER_URL,
          request_body: JSON.stringify(TRIGGER_BODY),
          response_body: JSON.stringify({ data: TRIGGER_RESPONSE }),
        }),
        requestLog({
          path: BULK_PATH,
          url: BULK_PATH,
          url_pattern: BULK_PATH,
          request_body: JSON.stringify(BULK_BODY),
          response_body: JSON.stringify({ data: [TRIGGER_RESPONSE, TRIGGER_RESPONSE] }),
        }),
        requestLog({
          path: BROADCAST_PATH,
          url: BROADCAST_PATH,
          url_pattern: BROADCAST_PATH,
          request_body: JSON.stringify(BROADCAST_BODY),
          response_body: JSON.stringify({ data: TRIGGER_RESPONSE }),
        }),
        requestLog({
          path: SUBSCRIBERS_PATH,
          url: SUBSCRIBERS_PATH,
          url_pattern: SUBSCRIBERS_PATH,
          status_code: 422,
          response_body: JSON.stringify(ERROR_BODY),
        }),
      ],
      { organizationId: session.organization._id, environmentId: session.environment._id, userId: session.user._id }
    );
  }

  async function seedRejectedTrigger() {
    await session.testServer?.getService(RequestLogRepository).create(
      requestLog({
        url: REJECTED_URL,
        status_code: 400,
        request_body: JSON.stringify({ name: 'welcome', to: 'sub-1', payload: REJECTED_PAYLOAD }),
        response_body: JSON.stringify(REJECTED_BODY),
      }),
      { organizationId: session.organization._id, environmentId: session.environment._id, userId: session.user._id }
    );
  }

  function searchByUrl(url: string) {
    return session.testAgent.get('/v1/activity/requests').query({ url });
  }

  async function listByPath(): Promise<Record<string, RequestLogResponseDto>> {
    const { body } = await session.testAgent.get('/v1/activity/requests').expect(200);
    expect(body.data).to.have.length(4);

    return Object.fromEntries(body.data.map((log: RequestLogResponseDto) => [log.path, log]));
  }

  for (const { name, hide, expected } of COMBINATIONS) {
    it(`with ${name}, shows an Author each body, the URL and the error as the field-aware rule says`, async () => {
      session = await createSessionWithHide(hide);
      await seedRequestLogs();
      await signInAsAuthor(session);

      const logs = await listByPath();

      expect(JSON.parse(logs[TRIGGER_PATH].requestBody)).to.deep.equal(expected.triggerBody);
      expect(logs[TRIGGER_PATH].url).to.equal(expected.triggerUrl);
      expect(JSON.parse(logs[TRIGGER_PATH].responseBody)).to.deep.equal({ data: TRIGGER_RESPONSE });
      expect(JSON.parse(logs[BULK_PATH].requestBody)).to.deep.equal(expected.bulkBody);
      expect(JSON.parse(logs[BULK_PATH].responseBody)).to.deep.equal({ data: [TRIGGER_RESPONSE, TRIGGER_RESPONSE] });
      expect(JSON.parse(logs[BROADCAST_PATH].requestBody)).to.deep.equal(expected.broadcastBody);
      expect(JSON.parse(logs[SUBSCRIBERS_PATH].responseBody)).to.deep.equal(expected.errorBody);
      expect(logs[TRIGGER_PATH]).to.deep.include({
        path: TRIGGER_PATH,
        urlPattern: TRIGGER_PATH,
        method: 'POST',
        statusCode: 201,
        durationMs: 42,
      });
      expect(logs[TRIGGER_PATH].redaction?.hidden).to.have.members(expected.triggerNote.hidden);
      expect(logs[TRIGGER_PATH].redaction?.wholeBlocks).to.have.members(expected.triggerNote.wholeBlocks);
    });

    it(`with ${name}, hides the values a rejected trigger's error quotes from an Author, in the list and on its own`, async () => {
      session = await createSessionWithHide(hide);
      await seedRejectedTrigger();
      await signInAsAuthor(session);

      const { body: list } = await session.testAgent.get('/v1/activity/requests').expect(200);
      expect(list.data).to.have.length(1);
      const { body: one } = await session.testAgent.get(`/v1/activity/requests/${list.data[0].id}`).expect(200);

      expect(JSON.parse(list.data[0].responseBody)).to.deep.equal(expected.rejectedBody);
      expect(JSON.parse(one.data.request.responseBody)).to.deep.equal(expected.rejectedBody);
    });

    it(`with ${name}, refuses an Author's search by URL, and keeps the other filters`, async () => {
      session = await createSessionWithHide(hide);
      await seedRequestLogs();
      await signInAsAuthor(session);

      const { body: refused } = await searchByUrl('otp=1234').expect(403);
      expect(refused.message).to.equal(HIDDEN_SEARCH_MESSAGE);

      const { body: unfiltered } = await searchByUrl('').expect(200);
      expect(unfiltered.data).to.have.length(4);

      const { body: byEndpoint } = await session.testAgent
        .get('/v1/activity/requests')
        .query({ endpoint: BULK_PATH })
        .expect(200);
      expect(byEndpoint.data.map((log: RequestLogResponseDto) => log.path)).to.deep.equal([BULK_PATH]);
    });
  }

  it('with Message content only, lets an Author search by URL, whose query values they see', async () => {
    session = await createSessionWithHide({ payload: 'off', messageContent: true, subscriber: false });
    await seedRequestLogs();
    await signInAsAuthor(session);

    const { body } = await searchByUrl('otp=1234').expect(200);

    expect(body.data.map((log: RequestLogResponseDto) => log.url)).to.deep.equal([TRIGGER_URL]);
  });

  describe('with every Hide option checked', () => {
    beforeEach(async () => {
      session = await createSessionWithHide();
    });

    it("shows an Author a request's body and its traces' raw data hidden, and an empty raw data as it is", async () => {
      await seedRequestLogs();
      const requestId = (await listByPath())[TRIGGER_PATH].id;
      await session.testServer?.getService(TraceLogRepository).createRequest(
        [RAW, ''].map((rawData) => ({
          created_at: LogRepository.formatDateTime64(new Date()),
          organization_id: session.organization._id,
          environment_id: session.environment._id,
          user_id: session.user._id,
          subscriber_id: '',
          external_subscriber_id: '',
          raw_data: rawData,
          entity_id: requestId,
          workflow_run_identifier: '',
          workflow_id: '',
          provider_id: '',
          event_type: 'request_received',
          title: 'Request received',
          status: 'success',
          message: '',
        }))
      );
      await signInAsAuthor(session);

      const { body } = await session.testAgent.get(`/v1/activity/requests/${requestId}`).expect(200);

      expect(JSON.parse(body.data.request.requestBody)).to.deep.equal({
        ...TRIGGER_BODY,
        to: HIDDEN_RECIPIENT,
        payload: { otp: H, orderId: H },
      });
      const rawData: string[] = body.data.traces.map((trace: { rawData: string }) => trace.rawData);
      // Both traces share a timestamp, so they may come back in either order.
      const hiddenTrace = rawData.findIndex((raw) => raw !== '');
      expect(rawData).to.have.members([JSON.stringify({ otp: H, step: H }), '']);
      expect(body.data.redaction.hidden).to.have.members([
        'request.url',
        ...HIDDEN_RECIPIENT_PATHS.map((path) => `request.${path}`),
      ]);
      expect(body.data.redaction.wholeBlocks).to.have.members([
        'request.requestBody.payload',
        `traces.${hiddenTrace}.rawData`,
      ]);
    });

    it('shows the Owner and an API key the stored logs, without a note', async () => {
      await seedRequestLogs();

      const ownerLogs = await listByPath();
      expect(JSON.parse(ownerLogs[TRIGGER_PATH].requestBody)).to.deep.equal(TRIGGER_BODY);
      expect(ownerLogs[TRIGGER_PATH].url).to.equal(TRIGGER_URL);
      expect(ownerLogs[TRIGGER_PATH]).to.not.have.property('redaction');

      const { body } = await session.testAgent
        .get('/v1/activity/requests')
        .set('Authorization', apiKeyHeader(session))
        .expect(200);
      const apiKeyLog = body.data.find((log: RequestLogResponseDto) => log.path === SUBSCRIBERS_PATH);
      expect(JSON.parse(apiKeyLog.responseBody)).to.deep.equal(ERROR_BODY);
      expect(apiKeyLog).to.not.have.property('redaction');
    });

    it('lets the Owner and an API key search by URL', async () => {
      await seedRequestLogs();

      const { body: ownerPage } = await searchByUrl('otp=1234').expect(200);
      const { body: apiKeyPage } = await searchByUrl('otp=1234')
        .set('Authorization', apiKeyHeader(session))
        .expect(200);

      for (const { data } of [ownerPage, apiKeyPage]) {
        expect(data.map((log: RequestLogResponseDto) => log.url)).to.deep.equal([TRIGGER_URL]);
      }
    });

    it('shows an Author the stored logs in Development', async () => {
      await session.switchToDevEnvironment();
      await seedRequestLogs();
      await signInAsAuthor(session);

      const logs = await listByPath();

      expect(JSON.parse(logs[TRIGGER_PATH].requestBody)).to.deep.equal(TRIGGER_BODY);
      expect(logs[TRIGGER_PATH].url).to.equal(TRIGGER_URL);
      expect(JSON.parse(logs[SUBSCRIBERS_PATH].responseBody)).to.deep.equal(ERROR_BODY);

      const { body: found } = await searchByUrl('otp=1234').expect(200);
      expect(found.data.map((log: RequestLogResponseDto) => log.url)).to.deep.equal([TRIGGER_URL]);
    });
  });
});

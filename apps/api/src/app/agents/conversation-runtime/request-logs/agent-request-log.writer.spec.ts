import { NotFoundException } from '@nestjs/common';
import { expect } from 'chai';
import sinon from 'sinon';
import { toNovuErrorBody } from './agent-request-log.util';
import { AgentRequestLogWriter, describePlatformApiOutcome, type PlatformApiCallLog } from './agent-request-log.writer';
import { AgentWebhookLog } from './agent-webhook-log';

const tenant = {
  organizationId: 'org-1',
  environmentId: 'env-1',
  agentId: 'a1',
  integrationIdentifier: 'slack-1',
  platform: 'slack',
};

function buildWebhookLog() {
  const payload = {
    type: 'event_callback',
    token: 'legacy-verification-token',
    event_id: 'Ev0CQGBE6KN3',
    event: { type: 'link_shared', user: 'U1' },
  };

  return new AgentWebhookLog({
    method: 'POST',
    url: '/v1/agents/a1/webhook/slack-1',
    urlPattern: '/v1/agents/:agentId/webhook/:integrationIdentifier',
    hostname: 'api.novu.co',
    ip: '1.2.3.4',
    userAgent: 'Slackbot 1.0',
    // As the controller passes it: the raw bytes to store, and the parsed body to read the event from.
    body: Buffer.from(JSON.stringify(payload)),
    parsedBody: payload,
  });
}

function buildCall(overrides: Partial<PlatformApiCallLog> = {}): PlatformApiCallLog {
  return {
    requestId: 'req_1',
    startedAt: Date.now(),
    organizationId: 'org-1',
    environmentId: 'env-1',
    userId: 'user-1',
    authType: 'ApiKey',
    apiKeyLast4: 'abcd',
    url: '/v1/agents/support/integrations/slack-1/platform-api',
    urlPattern: '/v1/agents/:identifier/integrations/:integrationIdentifier/platform-api',
    hostname: 'api.novu.co',
    ip: '1.2.3.4',
    userAgent: 'node',
    transactionId: 'Ev0CQGBE6KN3',
    platform: 'slack',
    apiMethod: 'chat.unfurl',
    requestBody: { method: 'POST', path: '/chat.unfurl', body: { channel: 'C1', token: 'xoxb-secret' } },
    responseBody: { status: 200, headers: {}, body: { ok: false, error: 'cannot_unfurl_url' } },
    novuStatus: 200,
    platformStatus: 200,
    outcome: { ok: false, error: 'cannot_unfurl_url' },
    ...overrides,
  };
}

describe('AgentRequestLogWriter', () => {
  let create: sinon.SinonStub;
  let createRequest: sinon.SinonStub;
  let getFlag: sinon.SinonStub;
  let writer: AgentRequestLogWriter;
  let previousAnalyticsLogs: string | undefined;

  beforeEach(() => {
    previousAnalyticsLogs = process.env.IS_ANALYTICS_LOGS_ENABLED;
    process.env.IS_ANALYTICS_LOGS_ENABLED = 'true';
    create = sinon.stub().resolves();
    createRequest = sinon.stub().resolves();
    getFlag = sinon.stub().resolves(true);
    writer = new AgentRequestLogWriter(
      { create, identifierPrefix: 'req_' } as never,
      { createRequest } as never,
      { getFlag } as never,
      { setContext: sinon.stub(), warn: sinon.stub() } as never
    );
  });

  afterEach(() => {
    process.env.IS_ANALYTICS_LOGS_ENABLED = previousAnalyticsLogs;
    sinon.restore();
  });

  describe('writeWebhook', () => {
    it('writes a WEBHOOK row for the organization, with the redacted payload and its traces', async () => {
      const log = buildWebhookLog();
      log.resolved(tenant);
      log.trace('agent_webhook_subscriber_matched', 'success', 'Subscriber sub-1');
      log.bridgeFailed('Bridge returned 500: Internal Server Error');

      await writer.writeWebhook(log);

      expect(getFlag.firstCall.args[0]).to.deep.include({
        key: 'IS_AGENT_WEBHOOK_LOGS_ENABLED',
        organization: { _id: 'org-1' },
        environment: { _id: 'env-1' },
      });

      const [row, context] = create.firstCall.args;
      expect(row).to.include({
        method: 'WEBHOOK',
        path: 'slack · link_shared',
        url: '/v1/agents/a1/webhook/slack-1',
        url_pattern: '/v1/agents/:agentId/webhook/:integrationIdentifier',
        status_code: 502,
        transaction_id: 'Ev0CQGBE6KN3',
        source: 'agent_webhook',
        organization_id: 'org-1',
        environment_id: 'env-1',
        response_body: '',
        auth_type: '',
        api_key_last4: '',
      });
      expect(JSON.parse(row.request_body).token).to.equal('[redacted]');
      expect(context).to.deep.equal({ organizationId: 'org-1', environmentId: 'env-1' });

      const traces = createRequest.firstCall.args[0];
      expect(traces.map((trace: { event_type: string }) => trace.event_type)).to.deep.equal([
        'agent_webhook_received',
        'agent_webhook_agent_resolved',
        'agent_webhook_subscriber_matched',
        'agent_webhook_bridge_failed',
      ]);
      expect(traces.every((trace: { entity_id: string }) => trace.entity_id === row.id)).to.equal(true);
      expect(traces.every((trace: { organization_id: string }) => trace.organization_id === 'org-1')).to.equal(true);
    });

    it('generates a transaction id when the platform sent no event id', async () => {
      const log = new AgentWebhookLog({
        ...buildWebhookLog().request,
        body: { type: 'message' },
        parsedBody: undefined,
      });
      log.resolved({ ...tenant, platform: 'teams' });
      log.handedOff('onMessage handed to the agent runtime');

      await writer.writeWebhook(log);

      expect(create.firstCall.args[0].transaction_id).to.match(/^txn_/);
      expect(create.firstCall.args[0].status_code).to.equal(200);
    });

    it('writes nothing when Novu neither acted nor failed', async () => {
      const log = buildWebhookLog();
      log.resolved(tenant);

      await writer.writeWebhook(log);

      expect(create.called).to.equal(false);
    });

    it('writes nothing with the flag off or analytics logs off', async () => {
      const log = buildWebhookLog();
      log.resolved(tenant);
      log.handedOff('handed');

      getFlag.resolves(false);
      await writer.writeWebhook(log);
      expect(create.called).to.equal(false);

      getFlag.resolves(true);
      process.env.IS_ANALYTICS_LOGS_ENABLED = 'false';
      await writer.writeWebhook(log);
      expect(create.called).to.equal(false);
    });

    it('never throws when ClickHouse fails', async () => {
      create.rejects(new Error('ClickHouse down'));
      const log = buildWebhookLog();
      log.resolved(tenant);
      log.handedOff('handed');

      await writer.writeWebhook(log);
    });
  });

  describe('writePlatformApiCall', () => {
    it("lists an ok: false answer as 424 and keeps Novu's 200 in the trace", async () => {
      await writer.writePlatformApiCall(buildCall());

      const [row] = create.firstCall.args;
      expect(row).to.include({
        id: 'req_1',
        method: 'POST',
        path: 'slack · chat.unfurl',
        status_code: 424,
        transaction_id: 'Ev0CQGBE6KN3',
        source: 'http',
        auth_type: 'ApiKey',
        api_key_last4: 'abcd',
      });
      expect(JSON.parse(row.request_body).body).to.deep.equal({ channel: 'C1', token: '[redacted]' });
      expect(JSON.parse(row.response_body).body.error).to.equal('cannot_unfurl_url');

      const [trace] = createRequest.firstCall.args[0];
      expect(trace).to.include({ event_type: 'agent_platform_api_responded', status: 'warning', entity_id: 'req_1' });
      expect(trace.message).to.equal(
        'slack answered HTTP 200 · ok: false · error: cannot_unfurl_url · Novu answered the caller HTTP 200'
      );
    });

    it('never stores a header: rows have no header column and the bodies carry none', async () => {
      await writer.writePlatformApiCall(buildCall());

      const serialized = JSON.stringify(create.firstCall.args[0]);
      expect(serialized).not.to.include('xoxb-secret');
      expect(serialized).not.to.include('Bearer');
      expect(serialized.toLowerCase()).not.to.include('authorization');
    });

    it('lists a timeout as 502 and a call without a transaction id unlinked', async () => {
      await writer.writePlatformApiCall(
        buildCall({
          transactionId: undefined,
          timedOut: true,
          novuStatus: 422,
          platformStatus: undefined,
          outcome: undefined,
          responseBody: { statusCode: 422, message: 'The platform did not answer in time.' },
        })
      );

      expect(create.firstCall.args[0]).to.include({ status_code: 502, transaction_id: '' });
    });

    it('writes nothing with analytics logs off', async () => {
      process.env.IS_ANALYTICS_LOGS_ENABLED = 'false';

      await writer.writePlatformApiCall(buildCall());

      expect(create.called).to.equal(false);
    });
  });

  it('describes a call Novu refused before reaching the platform', () => {
    expect(describePlatformApiOutcome({ platform: 'slack', novuStatus: 403 })).to.equal(
      'Novu did not call the platform · Novu answered the caller HTTP 403'
    );
  });

  it("keeps Novu's 4xx message and only the status name of a 5xx", () => {
    expect(toNovuErrorBody(new NotFoundException('Agent "x" was not found.'))).to.deep.equal({
      statusCode: 404,
      message: 'Agent "x" was not found.',
    });
    expect(toNovuErrorBody(new Error('secret upstream detail'))).to.deep.equal({
      statusCode: 500,
      message: 'Internal Server Error',
    });
  });
});

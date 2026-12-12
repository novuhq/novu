import { expect } from 'chai';
import { describeAgentWebhookEvent } from './agent-webhook-event';
import { AgentWebhookLog, currentAgentWebhookLog, runWithAgentWebhookLog } from './agent-webhook-log';

const linkShared = {
  type: 'event_callback',
  event_id: 'Ev0CQGBE6KN3',
  event: { type: 'link_shared', user: 'U1' },
};

function buildLog(body: unknown = linkShared) {
  return new AgentWebhookLog({
    method: 'POST',
    url: '/v1/agents/a1/webhook/slack-1',
    urlPattern: '/v1/agents/:agentId/webhook/:integrationIdentifier',
    hostname: 'api.novu.co',
    ip: '1.2.3.4',
    userAgent: 'Slackbot',
    body,
  });
}

const tenant = {
  organizationId: 'org-1',
  environmentId: 'env-1',
  agentId: 'a1',
  integrationIdentifier: 'slack-1',
  platform: 'slack',
};

describe('AgentWebhookLog', () => {
  it('gets no row when Novu neither acted on the webhook nor failed on it', () => {
    const log = buildLog();
    log.resolved(tenant);

    expect(log.loggable).to.equal(false);
  });

  it('gets no row for an unknown agent, whatever happened', () => {
    const log = buildLog();
    log.misconfigured('Agent not found');

    expect(log.loggable).to.equal(false);
  });

  it('reads the event type and id from the payload once the agent is resolved', () => {
    const log = buildLog();
    log.resolved(tenant);

    expect(log.eventType).to.equal('link_shared');
    expect(log.eventId).to.equal('Ev0CQGBE6KN3');
  });

  it('is 200 when handed off, 422 when misconfigured, 502 when the bridge failed', () => {
    const handled = buildLog();
    handled.resolved(tenant);
    handled.handedOff('onMessage handed to the agent runtime');
    expect([handled.loggable, handled.statusCode]).to.deep.equal([true, 200]);

    const misconfigured = buildLog();
    misconfigured.resolved(tenant);
    misconfigured.misconfigured('Agent a1 is inactive');
    expect([misconfigured.loggable, misconfigured.statusCode]).to.deep.equal([true, 422]);

    const failed = buildLog();
    failed.resolved(tenant);
    failed.handedOff('onMessage handed to the agent runtime');
    failed.bridgeFailed('Bridge returned 500');
    expect([failed.loggable, failed.statusCode]).to.deep.equal([true, 502]);
  });

  it('never lets a later success hide a failure', () => {
    const log = buildLog();
    log.resolved(tenant);
    log.misconfigured('No bridge URL configured');
    log.handedOff('onMessage handed to the agent runtime');

    expect(log.statusCode).to.equal(422);
  });

  it('waits for tracked work, including work tracked while it waits, then ignores later records', async () => {
    const log = buildLog();
    log.resolved(tenant);
    let releaseBridge: () => void = () => undefined;

    log.track(
      (async () => {
        await Promise.resolve();
        log.handedOff('onMessage handed to the agent runtime');
        log.track(
          new Promise<void>((resolve) => {
            releaseBridge = () => {
              log.bridgeFailed('Bridge timed out');
              resolve();
            };
          })
        );
      })()
    );

    const settled = log.settle(1000);
    await new Promise((resolve) => setImmediate(resolve));
    releaseBridge();
    await settled;

    expect(log.statusCode).to.equal(502);

    log.handedOff('too late');
    expect(log.outcomeTrace?.message).not.to.include('too late');
  });

  it('stops waiting at the timeout and says so', async () => {
    const log = buildLog();
    log.resolved(tenant);
    log.handedOff('onMessage handed to the agent runtime');
    log.track(new Promise(() => undefined));

    await log.settle(10);

    expect(log.outcomeTrace?.message).to.include('still processing when the row was written');
  });

  it('folds the context into one outcome trace', () => {
    const log = buildLog();
    log.resolved(tenant);
    log.subscriberMatched('sub-1');
    log.handedOff('onMessage handed to the agent runtime');
    log.bridgeResponded('Bridge answered onMessage with HTTP 200 in 12 ms');
    log.responded(200);

    expect(log.outcomeTrace).to.include({ eventType: 'agent_webhook_bridge_responded', status: 'success' });
    expect(log.outcomeTrace?.message).to.equal(
      `Bridge answered onMessage with HTTP 200 in 12 ms · subscriber sub-1 · agent ${tenant.agentId} via ${tenant.integrationIdentifier}`
    );

    const rejected = buildLog();
    rejected.resolved(tenant);
    rejected.misconfigured('signature or verify token check failed');
    rejected.responded(401);
    expect(rejected.outcomeTrace?.message).to.include('Novu answered the platform HTTP 401');
  });

  it("is reachable inside the webhook's async context, and only for its own agent", async () => {
    const log = buildLog();
    log.resolved(tenant);

    await runWithAgentWebhookLog(log, async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      expect(currentAgentWebhookLog()).to.equal(log);
      expect(currentAgentWebhookLog('a1')).to.equal(log);
      expect(currentAgentWebhookLog('another-agent')).to.equal(undefined);
    });

    expect(currentAgentWebhookLog()).to.equal(undefined);
  });
});

describe('describeAgentWebhookEvent', () => {
  it('reads Slack events, interactions and slash commands', () => {
    expect(describeAgentWebhookEvent('slack', linkShared)).to.deep.equal({
      eventType: 'link_shared',
      eventId: 'Ev0CQGBE6KN3',
    });
    expect(
      describeAgentWebhookEvent('slack', { payload: JSON.stringify({ type: 'block_actions', trigger_id: '1.2.3' }) })
    ).to.deep.equal({ eventType: 'block_actions', eventId: '1.2.3' });
    expect(describeAgentWebhookEvent('slack', { command: '/deploy', trigger_id: '9.9' })).to.deep.equal({
      eventType: 'slash_command',
      eventId: '9.9',
    });
  });

  it('reads Teams activities, Telegram updates and WhatsApp changes', () => {
    expect(describeAgentWebhookEvent('teams', { type: 'message', id: 'act-1' })).to.deep.equal({
      eventType: 'message',
      eventId: 'act-1',
    });
    expect(describeAgentWebhookEvent('telegram', { update_id: 42, callback_query: {} })).to.deep.equal({
      eventType: 'callback_query',
      eventId: '42',
    });
    expect(
      describeAgentWebhookEvent('whatsapp', {
        entry: [{ changes: [{ field: 'messages', value: { messages: [{ id: 'wamid.1' }] } }] }],
      })
    ).to.deep.equal({ eventType: 'messages', eventId: 'wamid.1' });
  });

  it('falls back to a generic type for an unknown shape', () => {
    expect(describeAgentWebhookEvent('slack', undefined)).to.deep.equal({ eventType: 'webhook' });
    expect(describeAgentWebhookEvent('photon_imessage', {})).to.deep.equal({ eventType: 'webhook' });
  });
});

import { randomUUID } from 'node:crypto';
import { generateWebhookAppId, webhookSecretFingerprint } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import { AuditActionEnum, AuditActorTypeEnum, AuditResourceTypeEnum, AuditSourceEnum } from '@novu/shared';
import { testServer } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';
import { Webhook } from 'svix';
import { GetWebhookPortalTokenUsecase } from '../../outbound-webhooks/usecases/get-webhook-portal-token/get-webhook-portal-token.usecase';
import { RecordSvixEndpointEvent } from '../../outbound-webhooks/usecases/record-svix-endpoint-event/record-svix-endpoint-event.usecase';
import { expectNoSecretValues, expectOneAuditEvent, findAuditEvents, useAuditedSession } from './audit-e2e.helpers';

describe('Audit log: webhook endpoints, from Svix operational webhooks #novu-v2', () => {
  const session = useAuditedSession();
  const secret = `whsec_${Buffer.from('audit-logs-e2e-operational-secret').toString('base64')}`;
  const savedSecret = process.env.SVIX_OPERATIONAL_WEBHOOK_SECRET;
  let appUid: string;

  before(() => {
    process.env.SVIX_OPERATIONAL_WEBHOOK_SECRET = secret;
  });

  after(() => {
    process.env.SVIX_OPERATIONAL_WEBHOOK_SECRET = savedSecret;
  });

  beforeEach(async () => {
    appUid = generateWebhookAppId(session().organization._id, session().environment._id);
    await new EnvironmentRepository().update(
      { _id: session().environment._id, _organizationId: session().organization._id },
      { $set: { webhookAppId: appUid } }
    );
  });

  type SvixMessage = { id: string; payload: string };

  /** A message as Svix sends it, with an id of its own. */
  function newMessage(type: string, data: Record<string, unknown> = {}): SvixMessage {
    return {
      id: `msg_${randomUUID()}`,
      payload: JSON.stringify({
        type,
        timestamp: new Date().toISOString(),
        data: { appId: 'app_audit', appUid, endpointId: 'ep_audit', endpointUid: null, ...data },
      }),
    };
  }

  /** One delivery of a message, signed as it's sent, as Svix signs each retry. */
  function deliver(message: SvixMessage, signWith = secret) {
    const sentAt = new Date();

    return session()
      .testAgent.post('/v1/webhooks/svix')
      .set('Authorization', '')
      .set('Content-Type', 'application/json')
      .set('svix-id', message.id)
      .set('svix-timestamp', String(Math.floor(sentAt.getTime() / 1000)))
      .set('svix-signature', new Webhook(signWith).sign(message.id, sentAt, message.payload))
      .send(message.payload);
  }

  function sendEvent(type: string, data: Record<string, unknown> = {}, signWith = secret) {
    return deliver(newMessage(type, data), signWith);
  }

  const personActions: Array<[string, AuditActionEnum]> = [
    ['endpoint.created', AuditActionEnum.WEBHOOK_ENDPOINT_CREATED],
    ['endpoint.updated', AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED],
    ['endpoint.deleted', AuditActionEnum.WEBHOOK_ENDPOINT_DELETED],
    ['endpoint.enabled', AuditActionEnum.WEBHOOK_ENDPOINT_ENABLED],
  ];

  for (const [type, action] of personActions) {
    it(`records ${type} as a change someone made in the portal, whom Svix doesn't name`, async () => {
      await sendEvent(type).expect(204);

      const event = await expectOneAuditEvent(session(), action);
      expect(event.actor).to.deep.equal({ type: AuditActorTypeEnum.UNKNOWN });
      expect(event.source).to.equal(AuditSourceEnum.DASHBOARD);
      expect(event._environmentId).to.equal(session().environment._id);
      expect(event.resource).to.deep.include({ type: AuditResourceTypeEnum.WEBHOOK_ENDPOINT, id: 'ep_audit' });
    });
  }

  it('records Svix turning off an endpoint that keeps failing as Svix', async () => {
    await sendEvent('endpoint.disabled', { trigger: 'automatic', failSince: new Date().toISOString() }).expect(204);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED);
    expect(event.actor).to.deep.equal({ type: AuditActorTypeEnum.SERVICE, id: AuditSourceEnum.SVIX, name: 'Svix' });
    expect(event.source).to.equal(AuditSourceEnum.SVIX);
    expect(event.ip).to.equal(undefined);
  });

  it('records a person turning off an endpoint as unknown', async () => {
    await sendEvent('endpoint.disabled', { trigger: 'manual' }).expect(204);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED);
    expect(event.actor).to.deep.equal({ type: AuditActorTypeEnum.UNKNOWN });
  });

  it('refuses an event signed with another secret, and records nothing', async () => {
    const otherSecret = `whsec_${Buffer.from('somebody-else-operational-secret').toString('base64')}`;

    await sendEvent('endpoint.created', {}, otherSecret).expect(401);

    expect(await findAuditEvents(session(), AuditActionEnum.WEBHOOK_ENDPOINT_CREATED)).to.have.length(0);
  });

  it("records a change to the audit log's own endpoints for the organization, apart from any environment", async () => {
    appUid = `o-${session().organization._id}-audit`;

    await sendEvent('endpoint.created', { endpointUid: 'siem' }).expect(204);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WEBHOOK_ENDPOINT_CREATED);
    expect(event.actor).to.deep.equal({ type: AuditActorTypeEnum.UNKNOWN });
    expect(event.source).to.equal(AuditSourceEnum.DASHBOARD);
    expect(event._environmentId).to.equal(undefined);
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.WEBHOOK_ENDPOINT,
      id: 'ep_audit',
      identifier: 'siem',
    });
    expect(event.details).to.deep.equal({ webhooks: 'Audit logs' });
  });

  it("ignores the audit log endpoints of an organization this deployment doesn't hold", async () => {
    appUid = 'o-ffffffffffffffffffffffff-audit';

    await sendEvent('endpoint.created').expect(204);

    expect(await findAuditEvents(session(), AuditActionEnum.WEBHOOK_ENDPOINT_CREATED)).to.have.length(0);
  });

  it("ignores events about apps this deployment doesn't hold", async () => {
    appUid = 'o-ffffffffffffffffffffffff-e-ffffffffffffffffffffffff';

    await sendEvent('endpoint.created').expect(204);

    expect(await findAuditEvents(session(), AuditActionEnum.WEBHOOK_ENDPOINT_CREATED)).to.have.length(0);
  });

  describe('compared with what Svix says each endpoint is now', () => {
    const FIRST_SECRET = 'whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD';
    const ROTATED_SECRET = 'whsec_9Nh4bNyoW1sOvqzVJm2AyvJ3uE3G2rGK';
    let endpointId: string;
    let endpoint: { url: string; description: string; disabled: boolean; filterTypes: string[] | null };
    let signingSecret: string;

    beforeEach(() => {
      // Each test's endpoint is new to the audit log's memory of endpoints.
      endpointId = `ep_${randomUUID().replace(/-/g, '')}`;
      endpoint = { url: 'https://hooks.acme.com/novu', description: 'SIEM', disabled: false, filterTypes: null };
      signingSecret = FIRST_SECRET;

      const svix = {
        endpoint: {
          get: async () => ({ id: endpointId, ...endpoint }),
          getSecret: async () => ({ key: signingSecret }),
          list: async () => ({ data: [{ id: endpointId, ...endpoint }], done: true, iterator: null }),
        },
        authentication: {
          appPortalAccess: async () => ({ url: 'https://app.svix.com/login#key=e2e', token: 'appsk_e2e' }),
        },
      };
      const recorder = testServer.getService(RecordSvixEndpointEvent);
      const portal = testServer.getService(GetWebhookPortalTokenUsecase);

      // biome-ignore lint/plugin: the use case keeps its Svix client private, so the test swaps it in place
      sinon.replace(recorder as unknown as { svix: typeof svix }, 'svix', svix);
      // biome-ignore lint/plugin: the use case keeps its Svix client private, so the test swaps it in place
      sinon.replace(portal as unknown as { svix: typeof svix }, 'svix', svix);
      sinon.replace(recorder, 'toggleWaitMs', 200);
    });

    function sendAbout(type: string, data: Record<string, unknown> = {}) {
      return sendEvent(type, { endpointId, ...data }).expect(204);
    }

    /** Every webhook endpoint action recorded in the session's organization, oldest first. */
    async function actionsRecorded(): Promise<string[]> {
      const events = await Promise.all(
        Object.values(AuditActionEnum)
          .filter((action) => action.startsWith('webhook_endpoint.'))
          .map((action) => findAuditEvents(session(), action))
      );

      return events
        .flat()
        .sort((a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime())
        .map((event) => event.action);
    }

    it('records turning an endpoint off and on once each, whichever of the two events Svix sends arrives first', async () => {
      await sendAbout('endpoint.created');
      endpoint.disabled = true;
      await sendAbout('endpoint.updated');
      await sendAbout('endpoint.disabled', { trigger: 'manual' });
      endpoint.disabled = false;
      await sendAbout('endpoint.enabled');
      await sendAbout('endpoint.updated');

      expect(await actionsRecorded()).to.deep.equal([
        AuditActionEnum.WEBHOOK_ENDPOINT_CREATED,
        AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
        AuditActionEnum.WEBHOOK_ENDPOINT_ENABLED,
      ]);
    });

    it("does the same for the audit log's own endpoints, and for an endpoint it has no state for", async () => {
      appUid = `o-${session().organization._id}-audit`;
      endpoint.disabled = true;

      await Promise.all([sendAbout('endpoint.updated'), sendAbout('endpoint.disabled', { trigger: 'manual' })]);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED);
      expect(event.details).to.deep.equal({ webhooks: 'Audit logs' });
      expect(await findAuditEvents(session(), AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED)).to.have.length(0);
    });

    it('records a rotated signing secret as a rotation, never with the secret or a fingerprint of it', async () => {
      await sendAbout('endpoint.created');
      signingSecret = ROTATED_SECRET;
      await sendAbout('endpoint.updated');

      const event = await expectOneAuditEvent(session(), AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED, [
        FIRST_SECRET,
        ROTATED_SECRET,
        webhookSecretFingerprint(FIRST_SECRET),
        webhookSecretFingerprint(ROTATED_SECRET),
      ]);
      expect(event.actor).to.deep.equal({ type: AuditActorTypeEnum.UNKNOWN });
      expect(event.source).to.equal(AuditSourceEnum.DASHBOARD);
      expect(event.resource).to.deep.include({ id: endpointId, name: 'https://hooks.acme.com/novu' });
      expect(event.changes).to.deep.equal([]);
      expect(await findAuditEvents(session(), AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED)).to.have.length(0);
    });

    it('records the settings an update changed, with their values', async () => {
      await sendAbout('endpoint.created');
      endpoint.url = 'https://hooks.acme.com/v2';
      await sendAbout('endpoint.updated');

      const event = await expectOneAuditEvent(session(), AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED);
      expect(event.changes).to.deep.equal([
        { field: 'url', before: 'https://hooks.acme.com/novu', after: 'https://hooks.acme.com/v2' },
      ]);
      expect(event.resource.name).to.equal('https://hooks.acme.com/v2');
    });

    it('records an endpoint URL without the parts that can hold a key, and a change to them alone as changed', async () => {
      const keys = ['e2e-dd-key-one', 'e2e-dd-key-two', 'siem-e2e', 'e2e-pass'];
      endpoint.url = 'https://siem-e2e:e2e-pass@http-intake.logs.datadoghq.eu/api/v2/logs?dd-api-key=e2e-dd-key-one';
      await sendAbout('endpoint.created');
      endpoint.url = 'https://siem-e2e:e2e-pass@http-intake.logs.datadoghq.eu/api/v2/logs?dd-api-key=e2e-dd-key-two';
      await sendAbout('endpoint.updated');
      endpoint.url = 'https://http-intake.logs.datadoghq.com/api/v2/logs?dd-api-key=e2e-dd-key-two';
      await sendAbout('endpoint.updated');

      const created = await expectOneAuditEvent(session(), AuditActionEnum.WEBHOOK_ENDPOINT_CREATED, keys);
      expect(created.resource.name).to.equal('https://http-intake.logs.datadoghq.eu/api/v2/logs');

      const updates = await findAuditEvents(session(), AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED);
      expect(updates).to.have.length(2);

      const [keyChange, hostChange] = updates.sort(
        (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime()
      );
      expect(keyChange.changes).to.deep.equal([{ field: 'url', secret: true }]);
      expect(hostChange.changes).to.deep.equal([
        {
          field: 'url',
          before: 'https://http-intake.logs.datadoghq.eu/api/v2/logs',
          after: 'https://http-intake.logs.datadoghq.com/api/v2/logs',
        },
      ]);
      expect(hostChange.resource.name).to.equal('https://http-intake.logs.datadoghq.com/api/v2/logs');
      for (const update of updates) {
        expectNoSecretValues(update, keys);
      }
    });

    it("remembers an environment's endpoints as its portal opens, so a rotation on an older endpoint is told apart", async () => {
      await session().testAgent.get('/v2/outbound-webhooks/portal/token').expect(200);
      signingSecret = ROTATED_SECRET;
      await sendAbout('endpoint.updated');

      const event = await expectOneAuditEvent(session(), AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED);
      expectNoSecretValues(event, [FIRST_SECRET, ROTATED_SECRET]);
      expect(await findAuditEvents(session(), AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED)).to.have.length(0);
    });
  });
});

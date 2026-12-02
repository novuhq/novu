import { randomUUID } from 'node:crypto';
import { generateWebhookAppId } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import { AuditActionEnum, AuditActorTypeEnum, AuditResourceTypeEnum, AuditSourceEnum } from '@novu/shared';
import { expect } from 'chai';
import { Webhook } from 'svix';
import { expectOneAuditEvent, findAuditEvents, useAuditedSession } from './audit-e2e.helpers';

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

  it('records a message once when Svix delivers it again', async () => {
    const message = newMessage('endpoint.created');

    await deliver(message).expect(204);
    await deliver(message).expect(204);

    await expectOneAuditEvent(session(), AuditActionEnum.WEBHOOK_ENDPOINT_CREATED);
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

  it("ignores events about apps this deployment doesn't hold", async () => {
    appUid = 'o-ffffffffffffffffffffffff-e-ffffffffffffffffffffffff';

    await sendEvent('endpoint.created').expect(204);

    expect(await findAuditEvents(session(), AuditActionEnum.WEBHOOK_ENDPOINT_CREATED)).to.have.length(0);
  });
});

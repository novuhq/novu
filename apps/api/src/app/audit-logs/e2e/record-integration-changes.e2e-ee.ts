import { AuditLogService, encryptSecret, runWithAuditRequest } from '@novu/application-generic';
import { AuditEventRepository, IntegrationRepository } from '@novu/dal';
import {
  ApiAuthSchemeEnum,
  AuditActionEnum,
  AuditResourceTypeEnum,
  ChannelTypeEnum,
  EmailProviderIdEnum,
} from '@novu/shared';
import { testServer } from '@novu/testing';
import { expect } from 'chai';
import {
  changesByField,
  expectMemberFromDashboard,
  expectNoAuditEvent,
  expectNoSecretValues,
  expectOneAuditEvent,
  useAuditedSession,
} from './audit-e2e.helpers';

describe('Audit log: integrations #novu-v2', () => {
  const session = useAuditedSession();
  const integrationRepository = new IntegrationRepository();
  const API_KEY = 'SG.first-secret-value-1234';

  async function createSendGrid(identifier: string, name = 'SendGrid'): Promise<string> {
    const { body } = await session()
      .testAgent.post('/v1/integrations')
      .send({
        name,
        identifier,
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        credentials: { apiKey: API_KEY, from: 'alerts@example.com', senderName: 'Alerts' },
        active: true,
        check: false,
      })
      .expect(201);

    return body.data._id;
  }

  it('records a created integration once, without its credentials', async () => {
    const id = await createSendGrid('sendgrid-audit');

    const event = await expectOneAuditEvent(session(), AuditActionEnum.INTEGRATION_CREATED, [API_KEY]);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.INTEGRATION,
      id,
      identifier: 'sendgrid-audit',
      name: 'SendGrid',
    });
    expect(event.details).to.deep.equal({ providerId: EmailProviderIdEnum.SendGrid, channel: ChannelTypeEnum.EMAIL });
  });

  it('records which credentials changed, never their values', async () => {
    const id = await createSendGrid('sendgrid-audit');
    const webhookUrl = 'https://hooks.slack.com/services/T000/B000/audit-e2e';

    await session()
      .testAgent.put(`/v1/integrations/${id}`)
      .send({
        credentials: {
          apiKey: 'SG.rotated-secret-5678',
          from: 'billing@example.com',
          senderName: 'Alerts',
          webhookUrl,
        },
      })
      .expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.INTEGRATION_UPDATED, [
      API_KEY,
      'SG.rotated-secret-5678',
      'alerts@example.com',
      'billing@example.com',
      webhookUrl,
    ]);
    expectMemberFromDashboard(event, session());
    expect(changesByField(event)).to.deep.equal({
      'credentials.apiKey': { field: 'credentials.apiKey', secret: true },
      'credentials.from': { field: 'credentials.from', secret: true },
      'credentials.webhookUrl': { field: 'credentials.webhookUrl', secret: true },
    });
  });

  it('records nothing when a save sends the same credentials again', async () => {
    const id = await createSendGrid('sendgrid-audit');

    await session()
      .testAgent.put(`/v1/integrations/${id}`)
      .send({ credentials: { apiKey: API_KEY, from: 'alerts@example.com', senderName: 'Alerts' } })
      .expect(200);

    await expectNoAuditEvent(session(), AuditActionEnum.INTEGRATION_UPDATED);
  });

  it('records a deleted integration', async () => {
    const id = await createSendGrid('sendgrid-audit');

    await session().testAgent.delete(`/v1/integrations/${id}`).expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.INTEGRATION_DELETED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ id, name: 'SendGrid' });
  });

  /** Makes `integrationId`, or no email integration when it is `null`, the environment's primary one. */
  async function setEmailPrimaryDirectly(integrationId: string | null) {
    const scope = { _organizationId: session().organization._id, _environmentId: session().environment._id };

    await integrationRepository.update({ ...scope, channel: ChannelTypeEnum.EMAIL }, { $set: { primary: false } });

    if (integrationId) {
      await integrationRepository.update({ ...scope, _id: integrationId }, { $set: { primary: true } });
    }
  }

  it('records an integration set as primary, naming the one that was primary before', async () => {
    const firstId = await createSendGrid('sendgrid-first', 'SendGrid first');
    const secondId = await createSendGrid('sendgrid-second', 'SendGrid second');
    await setEmailPrimaryDirectly(firstId);

    await session().testAgent.post(`/v1/integrations/${secondId}/set-primary`).send({}).expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.INTEGRATION_PRIMARY_SET);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ id: secondId, identifier: 'sendgrid-second' });
    expect(changesByField(event)).to.deep.include({
      primary: { field: 'primary', before: false, after: true },
    });
    expect(event.details).to.deep.equal({
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      previousPrimary: { id: firstId, name: 'SendGrid first' },
    });
  });

  it("records a channel's first primary without naming one it replaced", async () => {
    const id = await createSendGrid('sendgrid-only');
    await setEmailPrimaryDirectly(null);

    await session().testAgent.post(`/v1/integrations/${id}/set-primary`).send({}).expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.INTEGRATION_PRIMARY_SET);
    expect(event.details).to.deep.equal({ providerId: EmailProviderIdEnum.SendGrid, channel: ChannelTypeEnum.EMAIL });
  });

  it('keeps a channel token set outside the integration update only as changed', async () => {
    const id = await createSendGrid('sendgrid-audit');
    const savedToken = encryptSecret('telegram-webhook-secret');

    // The report Telegram's webhook setup sends once it stores a new webhook secret.
    await runWithAuditRequest(
      {
        headers: {},
        user: {
          _id: session().user._id,
          organizationId: session().organization._id,
          environmentId: session().environment._id,
          roles: [],
          permissions: [],
          scheme: ApiAuthSchemeEnum.BEARER,
        },
      },
      () => undefined,
      () =>
        testServer.getService(AuditLogService).record({
          action: AuditActionEnum.INTEGRATION_UPDATED,
          organizationId: session().organization._id,
          environmentId: session().environment._id,
          resource: { type: AuditResourceTypeEnum.INTEGRATION, id, identifier: 'sendgrid-audit', name: 'SendGrid' },
          before: { credentials: { token: undefined } },
          after: { credentials: { token: savedToken } },
        })
    );

    const [event] = await new AuditEventRepository().find(
      { _organizationId: session().organization._id, action: AuditActionEnum.INTEGRATION_UPDATED },
      '*'
    );
    expect(event.changes).to.deep.equal([{ field: 'credentials.token', secret: true }]);
    expectNoSecretValues(event, ['telegram-webhook-secret']);
  });
});

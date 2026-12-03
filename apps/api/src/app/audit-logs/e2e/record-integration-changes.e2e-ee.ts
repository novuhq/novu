import { AuditLogService, encryptSecret, runWithAuditRequest } from '@novu/application-generic';
import { AuditEventRepository } from '@novu/dal';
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
  const API_KEY = 'SG.first-secret-value-1234';

  async function createSendGrid(identifier: string): Promise<string> {
    const { body } = await session()
      .testAgent.post('/v1/integrations')
      .send({
        name: 'SendGrid',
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

  it('shows a new secret only as changed, and other credentials with their values', async () => {
    const id = await createSendGrid('sendgrid-audit');

    await session()
      .testAgent.put(`/v1/integrations/${id}`)
      .send({ credentials: { apiKey: 'SG.rotated-secret-5678', from: 'billing@example.com', senderName: 'Alerts' } })
      .expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.INTEGRATION_UPDATED, [
      API_KEY,
      'SG.rotated-secret-5678',
    ]);
    expectMemberFromDashboard(event, session());
    expect(changesByField(event)).to.deep.equal({
      'credentials.apiKey': { field: 'credentials.apiKey', secret: true },
      'credentials.from': { field: 'credentials.from', before: 'alerts@example.com', after: 'billing@example.com' },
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

  it('records an integration set as primary', async () => {
    await createSendGrid('sendgrid-first');
    const secondId = await createSendGrid('sendgrid-second');

    await session().testAgent.post(`/v1/integrations/${secondId}/set-primary`).send({}).expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.INTEGRATION_PRIMARY_SET);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ id: secondId, identifier: 'sendgrid-second' });
    expect(changesByField(event)).to.deep.include({
      primary: { field: 'primary', before: false, after: true },
    });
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

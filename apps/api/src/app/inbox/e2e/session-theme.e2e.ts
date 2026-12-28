import { IntegrationRepository } from '@novu/dal';
import { ChannelTypeEnum, InAppProviderIdEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

const integrationRepository = new IntegrationRepository();
const APP_ORIGIN = 'http://localhost:3000';
const DASHBOARD_ORIGIN = 'https://dashboard.novu.co';

describe('Inbox theme report - /inbox/session/theme (POST) #novu-v2', () => {
  let session: UserSession;

  const inAppIntegration = () =>
    integrationRepository.findOne({
      _environmentId: session.environment._id,
      _organizationId: session.environment._organizationId,
      channel: ChannelTypeEnum.IN_APP,
      providerId: InAppProviderIdEnum.Novu,
    });

  const startSession = async (subscriberId: string, origin: string) => {
    const { body, status } = await session.testAgent
      .post('/v1/inbox/session')
      .set('origin', origin)
      .send({ applicationIdentifier: session.environment.identifier, subscriber: { subscriberId } });

    expect(status).to.equal(201);

    return body.data as { token: string; reportTheme?: boolean };
  };

  const reportTheme = (token: string, theme: Record<string, unknown>) =>
    session.testAgent.post('/v1/inbox/session/theme').set('Authorization', `Bearer ${token}`).send(theme);

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await integrationRepository.update(
      {
        _environmentId: session.environment._id,
        _organizationId: session.environment._organizationId,
        channel: ChannelTypeEnum.IN_APP,
        providerId: InAppProviderIdEnum.Novu,
      },
      { $set: { 'credentials.hmac': false, connected: false }, $unset: { firstConnection: 1 } }
    );
  });

  it('asks the app that connects the Inbox for its theme and saves what it reports', async () => {
    const first = await startSession('app-user', APP_ORIGIN);
    expect(first.reportTheme).to.equal(true);

    const { status } = await reportTheme(first.token, {
      variables: { colorPrimary: '#dd2450', borderRadius: '4px', colorBackground: 'red; } body { color: red' },
      fontFamily: 'Inter, sans-serif',
    });
    expect(status).to.equal(204);

    const integration = await inAppIntegration();
    expect(integration?.firstConnection?.subscriberId).to.equal('app-user');
    expect(integration?.firstConnection?.theme).to.deep.equal({
      variables: { colorPrimary: '#dd2450', borderRadius: '4px' },
      fontFamily: 'Inter, sans-serif',
    });

    // The same app is asked again on its next sessions, so a change of the look reaches the dashboard.
    const second = await startSession('app-user', APP_ORIGIN);
    expect(second.reportTheme).to.equal(true);

    await reportTheme(second.token, { variables: {} });
    expect((await inAppIntegration())?.firstConnection?.theme).to.equal(undefined);
  });

  it('does not ask another subscriber, and ignores a theme it sends', async () => {
    const first = await startSession('app-user', APP_ORIGIN);
    await reportTheme(first.token, { variables: { colorPrimary: '#dd2450' } });

    const other = await startSession('other-user', APP_ORIGIN);
    expect(other.reportTheme).to.equal(undefined);

    const { status } = await reportTheme(other.token, { variables: { colorPrimary: '#0000ff' } });
    expect(status).to.equal(204);
    expect((await inAppIntegration())?.firstConnection?.theme).to.deep.equal({
      variables: { colorPrimary: '#dd2450' },
    });
  });

  it('does not ask the dashboard for a theme', async () => {
    const dashboard = await startSession('app-user', DASHBOARD_ORIGIN);

    expect(dashboard.reportTheme).to.equal(undefined);
  });

  it('refuses a report without a session', async () => {
    const { status } = await session.testAgent
      .post('/v1/inbox/session/theme')
      .set('Authorization', 'Bearer invalid')
      .send({ variables: { colorPrimary: '#dd2450' } });

    expect(status).to.equal(401);
  });
});

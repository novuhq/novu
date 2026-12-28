import { decryptChannelEndpoint } from '@novu/application-generic';
import { ChannelEndpointRepository } from '@novu/dal';
import { ApiServiceLevelEnum, ENDPOINT_TYPES, MemberRoleEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import { apiKeyHeader, signInAsAuthor, signInAsOwner, useDataPrivacyEnv } from '../../../../e2e/data-privacy-hide';
import { createSubscribersService } from '../../channel-connections/e2e/helpers/channel-helpers';
import { createGrafanaIntegration, VALID_GRAFANA_WEBHOOK_URL } from './helpers/grafana-helpers';
import { createToolWebhookIntegration, VALID_TOOL_WEBHOOK_URL } from './helpers/tool-webhook-helpers';

const REFUSAL = 'Only Owners and Admins can add or change tool webhooks in Production.';
const OTHER_URL = 'https://example.com/tools/other';

/**
 * A subscriber's tool webhook also receives the headers saved on its integration. In Production only Owners and Admins
 * see those, so only they, and API keys, choose where a tool webhook sends.
 */
describe('Who can set tool webhooks in Production - /channel-endpoints #novu-v2', () => {
  useDataPrivacyEnv({ IS_DATA_PRIVACY_ENABLED: 'false' });
  const channelEndpointRepository = new ChannelEndpointRepository();
  let session: UserSession;

  /** An organization on a plan with roles. Starts in Development. */
  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
  });

  /** A dynamic tool webhook integration and a subscriber with one endpoint, in the current environment. */
  async function seedToolWebhook() {
    const integrationIdentifier = (await createToolWebhookIntegration(session)).identifier;
    const { subscriberId } = await createSubscribersService(session).createSubscriber();
    const create = () =>
      session.testAgent.post('/v1/channel-endpoints').send({
        integrationIdentifier,
        subscriberId,
        type: ENDPOINT_TYPES.TOOL_WEBHOOK,
        endpoint: { url: VALID_TOOL_WEBHOOK_URL },
      });
    const identifier = (await create().expect(201)).body.data.identifier as string;
    const update = () =>
      session.testAgent.patch(`/v1/channel-endpoints/${identifier}`).send({ endpoint: { url: OTHER_URL } });

    return { subscriberId, identifier, create, update };
  }

  async function findUrls(subscriberId: string) {
    const endpoints = await channelEndpointRepository.find({
      subscriberId,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    return endpoints.map(({ type, endpoint }) => (decryptChannelEndpoint(type, endpoint) as { url: string }).url);
  }

  it('refuses an Author in Production, and stores nothing', async () => {
    await session.switchToProdEnvironment();
    const { subscriberId, create, update } = await seedToolWebhook();
    await signInAsAuthor(session);

    for (const attempt of [create(), update()]) {
      const { body } = await attempt.expect(403);
      expect(body.message).to.equal(REFUSAL);
    }
    expect(await findUrls(subscriberId)).to.deep.equal([VALID_TOOL_WEBHOOK_URL]);
  });

  it('lets an Author in Production remove one, and set the other endpoint types', async () => {
    await session.switchToProdEnvironment();
    const { subscriberId, identifier } = await seedToolWebhook();
    const grafana = await createGrafanaIntegration(session);
    await signInAsAuthor(session);

    await session.testAgent.delete(`/v1/channel-endpoints/${identifier}`).expect(204);
    const { body } = await session.testAgent
      .post('/v1/channel-endpoints')
      .send({
        integrationIdentifier: grafana.identifier,
        subscriberId,
        type: ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
        endpoint: { url: VALID_GRAFANA_WEBHOOK_URL },
      })
      .expect(201);
    await session.testAgent
      .patch(`/v1/channel-endpoints/${body.data.identifier}`)
      .send({ endpoint: { url: VALID_GRAFANA_WEBHOOK_URL, authToken: 'rotated-token' } })
      .expect(200);
  });

  it('lets an Author set them in Development', async () => {
    const { create, update } = await seedToolWebhook();
    await signInAsAuthor(session);

    await create().expect(201);
    await update().expect(200);
  });

  it('lets an Owner, an Admin and an API key set them in Production', async () => {
    await session.switchToProdEnvironment();
    const { create, update } = await seedToolWebhook();

    for (const role of [MemberRoleEnum.OWNER, MemberRoleEnum.ADMIN]) {
      await signInAsOwner(session);
      await session.updateEETokenClaims({ org_role: role });
      await create().expect(201);
      await update().expect(200);
    }

    await signInAsAuthor(session);
    await create().set('Authorization', apiKeyHeader(session)).expect(201);
    await update().set('Authorization', apiKeyHeader(session)).expect(200);
  });

  it('answers an Author 404 for an endpoint that does not exist', async () => {
    await session.switchToProdEnvironment();
    await signInAsAuthor(session);

    await session.testAgent
      .patch('/v1/channel-endpoints/missing')
      .send({ endpoint: { url: OTHER_URL } })
      .expect(404);
  });
});

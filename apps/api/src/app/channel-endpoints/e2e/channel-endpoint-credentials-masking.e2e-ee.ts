import { decryptChannelEndpoint } from '@novu/application-generic';
import { ChannelEndpointRepository } from '@novu/dal';
import {
  ApiServiceLevelEnum,
  ENDPOINT_TYPES,
  FeatureFlagsKeysEnum,
  MASKED_SECRET_FILL,
  maskSecret,
  PermissionsEnum,
} from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import {
  createSlackIntegration,
  createSubscribersService,
} from '../../channel-connections/e2e/helpers/channel-helpers';
import {
  Authorize,
  asApiKey,
  asSessionMember,
  withFeatureFlags,
} from '../../channel-connections/e2e/helpers/credentials-masking-helpers';
import { createToolWebhookIntegration, VALID_TOOL_WEBHOOK_URL } from './helpers/tool-webhook-helpers';

type ToolWebhookEndpoint = { url: string; headers?: Record<string, string>; method?: string };

const MOVED_TOOL_WEBHOOK_URL = 'https://example.com/tools/moved';
const BEARER_TOKEN = 'Bearer secret-token';
const API_KEY_HEADER = 'key-1234567890abcdef';

const TOOL_WEBHOOK_ENDPOINT = {
  url: VALID_TOOL_WEBHOOK_URL,
  headers: { Authorization: BEARER_TOKEN, 'X-Api-Key': API_KEY_HEADER },
  method: 'POST',
} satisfies ToolWebhookEndpoint;

const MASKED_TOOL_WEBHOOK_ENDPOINT = {
  url: maskSecret(VALID_TOOL_WEBHOOK_URL),
  // A known authorization scheme shows, and only its token is masked.
  headers: { Authorization: maskSecret(BEARER_TOKEN), 'X-Api-Key': maskSecret(API_KEY_HEADER) },
  method: 'POST',
} satisfies ToolWebhookEndpoint;

function onEveryRoute(endpoint: ToolWebhookEndpoint) {
  return { create: endpoint, update: endpoint, get: endpoint, list: endpoint };
}

/**
 * A channel endpoint's secret fields (here a tool webhook's url and header values), as each caller sees them on
 * list, get, create and update: in full, masked, or as the fill alone. A mask sent back on update keeps the stored
 * secret; any other mask can't be saved.
 */
describe('Channel endpoint credentials masking - /channel-endpoints #novu-v2', () => {
  withFeatureFlags({
    [FeatureFlagsKeysEnum.IS_RBAC_ENABLED]: false,
    [FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED]: false,
  });

  const channelEndpointRepository = new ChannelEndpointRepository();
  let session: UserSession;
  let integrationIdentifier: string;
  let subscriberId: string;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);
    integrationIdentifier = (await createToolWebhookIntegration(session)).identifier;
    subscriberId = (await createSubscribersService(session).createSubscriber()).subscriberId;
  });

  async function createEndpoint(authorize: Authorize, endpoint: ToolWebhookEndpoint = TOOL_WEBHOOK_ENDPOINT) {
    return authorize(session.testAgent.post('/v1/channel-endpoints')).send({
      integrationIdentifier,
      subscriberId,
      type: ENDPOINT_TYPES.TOOL_WEBHOOK,
      endpoint,
    });
  }

  async function updateEndpoint(authorize: Authorize, identifier: string, endpoint: ToolWebhookEndpoint) {
    return authorize(session.testAgent.patch(`/v1/channel-endpoints/${identifier}`)).send({ endpoint });
  }

  async function endpointsReadBy(authorize: Authorize, identifier: string) {
    const got = await authorize(session.testAgent.get(`/v1/channel-endpoints/${identifier}`));
    const listed = await authorize(session.testAgent.get('/v1/channel-endpoints').query({ subscriberId }));
    expect(got.status, JSON.stringify(got.body)).to.equal(200);
    expect(listed.status, JSON.stringify(listed.body)).to.equal(200);

    return {
      get: got.body.data.endpoint,
      list: listed.body.data.find((channelEndpoint) => channelEndpoint.identifier === identifier)?.endpoint,
    };
  }

  /** Creates and updates a tool webhook endpoint with its full secrets as the caller, then reads it back by identifier and in the list. */
  async function endpointsReturnedTo(authorize: Authorize) {
    const created = await createEndpoint(authorize);
    expect(created.status, JSON.stringify(created.body)).to.equal(201);
    const { identifier } = created.body.data;

    const updated = await updateEndpoint(authorize, identifier, TOOL_WEBHOOK_ENDPOINT);
    expect(updated.status, JSON.stringify(updated.body)).to.equal(200);

    return {
      create: created.body.data.endpoint,
      update: updated.body.data.endpoint,
      ...(await endpointsReadBy(authorize, identifier)),
    };
  }

  async function findStoredEndpoint(identifier: string) {
    const stored = await channelEndpointRepository.findOne({
      identifier,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    return stored ? decryptChannelEndpoint(stored.type, stored.endpoint) : undefined;
  }

  describe('an API key', () => {
    withFeatureFlags({ [FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED]: true });

    it('gets the secrets in full on every route, whatever the dashboard mask flag', async () => {
      expect(await endpointsReturnedTo(asApiKey(session))).to.deep.equal(onEveryRoute(TOOL_WEBHOOK_ENDPOINT));
    });
  });

  describe('a session member', () => {
    it('gets the secrets in full on every route while IS_INTEGRATION_CREDENTIALS_MASK_ENABLED is off', async () => {
      expect(await endpointsReturnedTo(asSessionMember)).to.deep.equal(onEveryRoute(TOOL_WEBHOOK_ENDPOINT));
    });

    describe('with IS_INTEGRATION_CREDENTIALS_MASK_ENABLED on', () => {
      withFeatureFlags({ [FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED]: true });

      it('gets the secrets masked on every route', async () => {
        expect(await endpointsReturnedTo(asSessionMember)).to.deep.equal(onEveryRoute(MASKED_TOOL_WEBHOOK_ENDPOINT));
      });

      it('gets an endpoint without secrets as it is', async () => {
        const slackIntegration = await createSlackIntegration(session);
        const created = await session.testAgent.post('/v1/channel-endpoints').send({
          integrationIdentifier: slackIntegration.identifier,
          subscriberId,
          type: ENDPOINT_TYPES.SLACK_CHANNEL,
          endpoint: { channelId: 'C123456789' },
        });

        expect(created.status, JSON.stringify(created.body)).to.equal(201);
        expect(created.body.data.endpoint).to.deep.equal({ channelId: 'C123456789' });
      });
    });

    describe('without integration write access under RBAC', () => {
      withFeatureFlags({ [FeatureFlagsKeysEnum.IS_RBAC_ENABLED]: true });

      it('gets only the fill on list and get', async () => {
        const created = await createEndpoint(asSessionMember);
        expect(created.status, JSON.stringify(created.body)).to.equal(201);

        await session.updateEETokenClaims({ org_permissions: [PermissionsEnum.INTEGRATION_READ] });

        const filled = {
          url: MASKED_SECRET_FILL,
          headers: { Authorization: MASKED_SECRET_FILL, 'X-Api-Key': MASKED_SECRET_FILL },
          method: 'POST',
        };
        expect(await endpointsReadBy(asSessionMember, created.body.data.identifier)).to.deep.equal({
          get: filled,
          list: filled,
        });
      });
    });
  });

  describe('PATCH with masked secrets', () => {
    let identifier: string;

    beforeEach(async () => {
      const created = await createEndpoint(asSessionMember);
      expect(created.status, JSON.stringify(created.body)).to.equal(201);
      identifier = created.body.data.identifier;
    });

    it('keeps each stored secret sent back as its mask or the fill, and saves the other fields', async () => {
      const updated = await updateEndpoint(asApiKey(session), identifier, {
        url: maskSecret(VALID_TOOL_WEBHOOK_URL),
        headers: { Authorization: MASKED_SECRET_FILL, 'X-Api-Key': MASKED_SECRET_FILL },
        method: 'PUT',
      });

      expect(updated.status, JSON.stringify(updated.body)).to.equal(200);
      expect(updated.body.data.endpoint).to.deep.equal({ ...TOOL_WEBHOOK_ENDPOINT, method: 'PUT' });
      expect(await findStoredEndpoint(identifier)).to.deep.equal({ ...TOOL_WEBHOOK_ENDPOINT, method: 'PUT' });
    });

    it('rejects a mask that is not the stored secret', async () => {
      const updated = await updateEndpoint(asApiKey(session), identifier, {
        ...TOOL_WEBHOOK_ENDPOINT,
        headers: { ...TOOL_WEBHOOK_ENDPOINT.headers, 'X-Api-Key': maskSecret('key-0000000000other') },
      });

      expect(updated.status).to.equal(400);
      expect(updated.body.message).to.equal(
        "Masked values can't be saved: headers.X-Api-Key. Send the full secret instead."
      );
      expect(await findStoredEndpoint(identifier)).to.deep.equal(TOOL_WEBHOOK_ENDPOINT);
    });

    it('rejects masked headers sent next to a new url, so the stored secrets never go to it', async () => {
      const updated = await updateEndpoint(asSessionMember, identifier, {
        ...MASKED_TOOL_WEBHOOK_ENDPOINT,
        url: MOVED_TOOL_WEBHOOK_URL,
      });

      expect(updated.status).to.equal(400);
      expect(updated.body.message).to.equal(
        'The url changed, so send headers.Authorization and headers.X-Api-Key in full.'
      );
      expect(await findStoredEndpoint(identifier)).to.deep.equal(TOOL_WEBHOOK_ENDPOINT);
    });

    it('rejects masked secrets kept next to a Host header that names another site', async () => {
      const updated = await updateEndpoint(asSessionMember, identifier, {
        ...MASKED_TOOL_WEBHOOK_ENDPOINT,
        headers: { ...MASKED_TOOL_WEBHOOK_ENDPOINT.headers, Host: 'other-site.example' },
      });

      expect(updated.status).to.equal(400);
      expect(updated.body.message).to.equal('The Host header must match the url.');
      expect(await findStoredEndpoint(identifier)).to.deep.equal(TOOL_WEBHOOK_ENDPOINT);
    });

    it('saves a new url with its headers sent again in full', async () => {
      const moved = { ...TOOL_WEBHOOK_ENDPOINT, url: MOVED_TOOL_WEBHOOK_URL };

      const updated = await updateEndpoint(asSessionMember, identifier, moved);

      expect(updated.status, JSON.stringify(updated.body)).to.equal(200);
      expect(await findStoredEndpoint(identifier)).to.deep.equal(moved);
    });
  });

  describe('POST with a masked secret', () => {
    it('rejects it, as a mask is never a new secret', async () => {
      const created = await createEndpoint(asApiKey(session), {
        ...TOOL_WEBHOOK_ENDPOINT,
        headers: { Authorization: MASKED_SECRET_FILL },
      });

      expect(created.status).to.equal(400);
      expect(created.body.message).to.equal(
        "Masked values can't be saved: headers.Authorization. Send the full secret instead."
      );
    });
  });
});

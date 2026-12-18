import { decryptChannelConnectionAuth } from '@novu/application-generic';
import { ChannelConnectionRepository, IntegrationRepository } from '@novu/dal';
import {
  ApiServiceLevelEnum,
  ChannelTypeEnum,
  ChatProviderIdEnum,
  FeatureFlagsKeysEnum,
  MASKED_SECRET_FILL,
  maskSecret,
  PermissionsEnum,
} from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import { createSlackIntegration, createSubscribersService } from './helpers/channel-helpers';
import { Authorize, asApiKey, asSessionMember, withFeatureFlags } from './helpers/credentials-masking-helpers';

const ACCESS_TOKEN = 'xoxb-1234567890-abcdefghij';
const REFRESH_TOKEN = 'xoxe-1-refresh-token-abcdefghij';
const MASKED_VALUES_ERROR = "Masked values can't be saved: auth.accessToken. Send the full secret instead.";

function onEveryRoute(accessToken: string) {
  return { create: accessToken, update: accessToken, get: accessToken, list: accessToken };
}

/**
 * A channel connection's access token, as each caller sees it on list, get, create and update: in full, masked, or
 * as the fill alone. A mask sent back on update keeps the stored auth; any other mask can't be saved.
 */
describe('Channel connection credentials masking - /channel-connections #novu-v2', () => {
  withFeatureFlags({
    [FeatureFlagsKeysEnum.IS_RBAC_ENABLED]: false,
    [FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED]: false,
    [FeatureFlagsKeysEnum.IS_SUBSCRIBER_CREDENTIALS_API_KEY_MASK_ENABLED]: false,
  });

  const integrationRepository = new IntegrationRepository();
  const channelConnectionRepository = new ChannelConnectionRepository();
  let session: UserSession;
  let integrationIdentifier: string;
  let subscriberId: string;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);
    integrationIdentifier = (await createSlackIntegration(session)).identifier;
    subscriberId = (await createSubscribersService(session).createSubscriber()).subscriberId;
  });

  async function createConnection(authorize: Authorize, auth: Record<string, string> = { accessToken: ACCESS_TOKEN }) {
    return authorize(session.testAgent.post('/v1/channel-connections')).send({
      integrationIdentifier,
      subscriberId,
      workspace: { id: 'T123456', name: 'Workspace' },
      auth,
    });
  }

  async function updateConnection(authorize: Authorize, identifier: string, auth: Record<string, string>) {
    return authorize(session.testAgent.patch(`/v1/channel-connections/${identifier}`)).send({
      workspace: { id: 'T123456', name: 'Renamed workspace' },
      auth,
    });
  }

  async function accessTokensReadBy(authorize: Authorize, identifier: string) {
    const got = await authorize(session.testAgent.get(`/v1/channel-connections/${identifier}`));
    const listed = await authorize(session.testAgent.get('/v1/channel-connections').query({ subscriberId }));
    expect(got.status, JSON.stringify(got.body)).to.equal(200);
    expect(listed.status, JSON.stringify(listed.body)).to.equal(200);

    return {
      get: got.body.data.auth.accessToken,
      list: listed.body.data.find((connection) => connection.identifier === identifier)?.auth.accessToken,
    };
  }

  /** Creates and updates a connection with `ACCESS_TOKEN` as the caller, then reads it back by identifier and in the list. */
  async function accessTokensReturnedTo(authorize: Authorize) {
    const created = await createConnection(authorize);
    expect(created.status, JSON.stringify(created.body)).to.equal(201);
    const { identifier } = created.body.data;

    const updated = await updateConnection(authorize, identifier, { accessToken: ACCESS_TOKEN });
    expect(updated.status, JSON.stringify(updated.body)).to.equal(200);

    return {
      create: created.body.data.auth.accessToken,
      update: updated.body.data.auth.accessToken,
      ...(await accessTokensReadBy(authorize, identifier)),
    };
  }

  async function findStoredAuth(identifier: string) {
    const stored = await channelConnectionRepository.findOne({
      identifier,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    return decryptChannelConnectionAuth(stored?.auth);
  }

  describe('an API key', () => {
    describe('with IS_SUBSCRIBER_CREDENTIALS_API_KEY_MASK_ENABLED off', () => {
      withFeatureFlags({ [FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED]: true });

      it('gets the access token in full on every route, whatever the dashboard mask flag', async () => {
        expect(await accessTokensReturnedTo(asApiKey(session))).to.deep.equal(onEveryRoute(ACCESS_TOKEN));
      });
    });

    describe('with IS_SUBSCRIBER_CREDENTIALS_API_KEY_MASK_ENABLED on', () => {
      withFeatureFlags({ [FeatureFlagsKeysEnum.IS_SUBSCRIBER_CREDENTIALS_API_KEY_MASK_ENABLED]: true });

      it('gets the access token masked on every route', async () => {
        expect(await accessTokensReturnedTo(asApiKey(session))).to.deep.equal(onEveryRoute(maskSecret(ACCESS_TOKEN)));
      });
    });
  });

  describe('a session member', () => {
    it('gets the access token in full on every route while IS_INTEGRATION_CREDENTIALS_MASK_ENABLED is off', async () => {
      expect(await accessTokensReturnedTo(asSessionMember)).to.deep.equal(onEveryRoute(ACCESS_TOKEN));
    });

    describe('with IS_INTEGRATION_CREDENTIALS_MASK_ENABLED on', () => {
      withFeatureFlags({ [FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED]: true });

      it('gets the access token masked on every route', async () => {
        expect(await accessTokensReturnedTo(asSessionMember)).to.deep.equal(onEveryRoute(maskSecret(ACCESS_TOKEN)));
      });
    });

    describe('without integration write access under RBAC', () => {
      withFeatureFlags({ [FeatureFlagsKeysEnum.IS_RBAC_ENABLED]: true });

      it('gets only the fill on list and get', async () => {
        const created = await createConnection(asSessionMember);
        expect(created.status, JSON.stringify(created.body)).to.equal(201);

        await session.updateEETokenClaims({ org_permissions: [PermissionsEnum.INTEGRATION_READ] });

        expect(await accessTokensReadBy(asSessionMember, created.body.data.identifier)).to.deep.equal({
          get: MASKED_SECRET_FILL,
          list: MASKED_SECRET_FILL,
        });
      });
    });
  });

  describe('a connection to the Novu-managed demo Slack app', () => {
    beforeEach(async () => {
      integrationIdentifier = (
        await integrationRepository.create({
          _organizationId: session.organization._id,
          _environmentId: session.environment._id,
          providerId: ChatProviderIdEnum.Novu,
          channel: ChannelTypeEnum.CHAT,
          credentials: {},
          active: true,
          identifier: `novu-slack-${Date.now()}`,
        })
      ).identifier;
    });

    it('never returns the access token, even to a caller that sees credentials in full', async () => {
      expect(await accessTokensReturnedTo(asApiKey(session))).to.deep.equal(onEveryRoute(MASKED_SECRET_FILL));
    });
  });

  describe('PATCH with a masked access token', () => {
    let identifier: string;
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();

    beforeEach(async () => {
      integrationIdentifier = (
        await integrationRepository.create({
          _organizationId: session.organization._id,
          _environmentId: session.environment._id,
          providerId: ChatProviderIdEnum.Slack,
          channel: ChannelTypeEnum.CHAT,
          credentials: { clientId: 'slack-client-id', secretKey: 'slack-client-secret' },
          active: true,
          identifier: `slack-rotation-${Date.now()}`,
        })
      ).identifier;

      const created = await createConnection(asSessionMember, {
        accessToken: ACCESS_TOKEN,
        refreshToken: REFRESH_TOKEN,
        expiresAt,
      });
      expect(created.status, JSON.stringify(created.body)).to.equal(201);
      identifier = created.body.data.identifier;
    });

    for (const [name, mask] of [
      ['the fill', MASKED_SECRET_FILL],
      ['the mask of the stored token', maskSecret(ACCESS_TOKEN)],
    ]) {
      it(`keeps the stored auth as a whole when sent ${name}`, async () => {
        const updated = await updateConnection(asApiKey(session), identifier, {
          accessToken: mask,
          refreshToken: 'xoxe-1-another-refresh-token',
        });

        expect(updated.status, JSON.stringify(updated.body)).to.equal(200);
        expect(updated.body.data.workspace.name).to.equal('Renamed workspace');
        expect(updated.body.data.auth.accessToken).to.equal(ACCESS_TOKEN);
        expect(await findStoredAuth(identifier)).to.deep.include({
          accessToken: ACCESS_TOKEN,
          refreshToken: REFRESH_TOKEN,
          expiresAt,
        });
      });
    }

    it('rejects a mask that is not the stored token', async () => {
      const updated = await updateConnection(asApiKey(session), identifier, {
        accessToken: maskSecret('xoxb-another-token-0000'),
      });

      expect(updated.status).to.equal(400);
      expect(updated.body.message).to.equal(MASKED_VALUES_ERROR);
      expect((await findStoredAuth(identifier))?.accessToken).to.equal(ACCESS_TOKEN);
    });
  });

  describe('POST with a masked access token', () => {
    it('rejects it, as a mask is never a new secret', async () => {
      const created = await createConnection(asApiKey(session), { accessToken: MASKED_SECRET_FILL });

      expect(created.status).to.equal(400);
      expect(created.body.message).to.equal(MASKED_VALUES_ERROR);
    });
  });
});

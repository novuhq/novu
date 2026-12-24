import { ENDPOINT_TYPES, HIDDEN_VALUE, maskSecret } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import {
  apiKeyHeader,
  createSessionWithHide,
  signInAsAuthor,
  signInAsOwner,
  useDataPrivacyEnv,
} from '../../../../e2e/data-privacy-hide';
import {
  createSlackIntegration,
  createSubscribersService,
} from '../../channel-connections/e2e/helpers/channel-helpers';
import { createToolWebhookIntegration, VALID_TOOL_WEBHOOK_URL } from './helpers/tool-webhook-helpers';

const H = HIDDEN_VALUE;
const WEBHOOK_URL = 'https://hooks.example.com/maya-secret';
const ACCESS_TOKEN = 'xoxb-maya-secret';

/** Each test starts in Production with Hide on, signed in as the Owner who turned it on. */
describe('Channel credentials under Hide - /channel-endpoints, /channel-connections #novu-v2', () => {
  useDataPrivacyEnv();
  let session: UserSession;

  beforeEach(async () => {
    session = await createSessionWithHide();
  });

  /** A webhook endpoint and a Slack connection for one subscriber, created by the Owner in the current environment. */
  async function seedCredentials() {
    const integration = await createSlackIntegration(session);
    const subscriber = await createSubscribersService(session).createSubscriber();

    const { body: endpoint } = await session.testAgent
      .post('/v1/channel-endpoints')
      .send({
        integrationIdentifier: integration.identifier,
        subscriberId: subscriber.subscriberId,
        type: ENDPOINT_TYPES.WEBHOOK,
        endpoint: { url: WEBHOOK_URL },
      })
      .expect(201);
    const { body: connection } = await session.testAgent
      .post('/v1/channel-connections')
      .send({
        integrationIdentifier: integration.identifier,
        subscriberId: subscriber.subscriberId,
        workspace: { id: 'T123', name: 'Acme HQ' },
        auth: { accessToken: ACCESS_TOKEN },
      })
      .expect(201);

    return {
      endpointId: endpoint.data.identifier as string,
      connectionId: connection.data.identifier as string,
      subscriberId: subscriber.subscriberId,
      integrationIdentifier: integration.identifier,
    };
  }

  async function readAsOwner(path: string) {
    await signInAsOwner(session);
    const { body } = await session.testAgent.get(path).expect(200);

    return body.data;
  }

  it('shows an Author each endpoint and connection with its credentials hidden, keys and IDs kept', async () => {
    const { endpointId, connectionId, subscriberId } = await seedCredentials();
    await signInAsAuthor(session);

    const { body: endpoint } = await session.testAgent.get(`/v1/channel-endpoints/${endpointId}`).expect(200);
    expect(endpoint.data).to.deep.include({
      identifier: endpointId,
      subscriberId,
      type: ENDPOINT_TYPES.WEBHOOK,
      endpoint: { url: H },
      redaction: { hidden: [], wholeBlocks: ['endpoint'], filtered: [] },
    });

    const { body: endpoints } = await session.testAgent
      .get('/v1/channel-endpoints')
      .query({ subscriberId })
      .expect(200);
    // A response with its own `data` isn't wrapped again.
    expect(endpoints.data.map((item) => item.endpoint)).to.deep.equal([{ url: H }]);
    expect(endpoints.totalCount).to.equal(1);

    const { body: connection } = await session.testAgent.get(`/v1/channel-connections/${connectionId}`).expect(200);
    expect(connection.data).to.deep.include({
      identifier: connectionId,
      subscriberId,
      workspace: { id: 'T123', name: H },
      auth: { accessToken: H },
      redaction: { hidden: ['workspace.name'], wholeBlocks: ['auth'], filtered: [] },
    });

    const { body: connections } = await session.testAgent
      .get('/v1/channel-connections')
      .query({ subscriberId })
      .expect(200);
    expect(connections.data.map((item) => item.auth)).to.deep.equal([{ accessToken: H }]);
  });

  it('shows the Owner and an API key the real credentials', async () => {
    const { endpointId, connectionId } = await seedCredentials();

    const { body: ownerView } = await session.testAgent.get(`/v1/channel-endpoints/${endpointId}`).expect(200);
    expect(ownerView.data.endpoint).to.deep.equal({ url: WEBHOOK_URL });
    expect(ownerView.data).to.not.have.property('redaction');

    const { body: apiKeyView } = await session.testAgent
      .get(`/v1/channel-connections/${connectionId}`)
      .set('Authorization', apiKeyHeader(session))
      .expect(200);
    expect(apiKeyView.data.auth).to.deep.equal({ accessToken: ACCESS_TOKEN });
    expect(apiKeyView.data.workspace.name).to.equal('Acme HQ');
  });

  it('shows an Author the real credentials in Development', async () => {
    await session.switchToDevEnvironment();
    const { endpointId, connectionId } = await seedCredentials();
    await signInAsAuthor(session);

    const { body: endpoint } = await session.testAgent.get(`/v1/channel-endpoints/${endpointId}`).expect(200);
    expect(endpoint.data.endpoint).to.deep.equal({ url: WEBHOOK_URL });

    const { body: connection } = await session.testAgent.get(`/v1/channel-connections/${connectionId}`).expect(200);
    expect(connection.data.auth).to.deep.equal({ accessToken: ACCESS_TOKEN });
  });

  it('keeps the stored credentials when an Author saves back the hidden values', async () => {
    const { endpointId, connectionId } = await seedCredentials();
    await signInAsAuthor(session);

    const { body: updatedEndpoint } = await session.testAgent
      .patch(`/v1/channel-endpoints/${endpointId}`)
      .send({ endpoint: { url: H } })
      .expect(200);
    expect(updatedEndpoint.data.endpoint).to.deep.equal({ url: H });

    await session.testAgent
      .patch(`/v1/channel-connections/${connectionId}`)
      .send({ workspace: { id: 'T123', name: H }, auth: { accessToken: H } })
      .expect(200);

    expect((await readAsOwner(`/v1/channel-endpoints/${endpointId}`)).endpoint).to.deep.equal({ url: WEBHOOK_URL });
    const connection = await readAsOwner(`/v1/channel-connections/${connectionId}`);
    expect(connection.workspace).to.deep.include({ id: 'T123', name: 'Acme HQ' });
    expect(connection.auth).to.deep.equal({ accessToken: ACCESS_TOKEN });
  });

  it('saves the new value an Author types in place of a hidden one', async () => {
    const { endpointId } = await seedCredentials();
    await signInAsAuthor(session);

    await session.testAgent
      .patch(`/v1/channel-endpoints/${endpointId}`)
      .send({ endpoint: { url: 'https://hooks.example.com/rotated' } })
      .expect(200);

    expect((await readAsOwner(`/v1/channel-endpoints/${endpointId}`)).endpoint).to.deep.equal({
      url: 'https://hooks.example.com/rotated',
    });
  });

  it('refuses an Author’s update that keeps a hidden secret next to a new URL, so the secret goes nowhere new', async () => {
    const integration = await createToolWebhookIntegration(session);
    const subscriber = await createSubscribersService(session).createSubscriber();
    const stored = { url: VALID_TOOL_WEBHOOK_URL, headers: { Authorization: 'Bearer maya-secret' } };
    const { body: created } = await session.testAgent
      .post('/v1/channel-endpoints')
      .send({
        integrationIdentifier: integration.identifier,
        subscriberId: subscriber.subscriberId,
        type: ENDPOINT_TYPES.TOOL_WEBHOOK,
        endpoint: stored,
      })
      .expect(201);
    const endpointId = created.data.identifier as string;
    await signInAsAuthor(session);

    const { body } = await session.testAgent
      .patch(`/v1/channel-endpoints/${endpointId}`)
      .send({ endpoint: { url: 'https://attacker.example.com/hook', headers: { Authorization: H } } })
      .expect(400);
    expect(body.message).to.equal(
      "Hidden values in endpoint can't be kept next to new ones. Send all of endpoint again."
    );

    expect((await readAsOwner(`/v1/channel-endpoints/${endpointId}`)).endpoint).to.deep.include(stored);
  });

  it('refuses an Author’s update with a hidden value where nothing is stored', async () => {
    const { endpointId } = await seedCredentials();
    await signInAsAuthor(session);

    const { body } = await session.testAgent
      .patch(`/v1/channel-endpoints/${endpointId}`)
      .send({ endpoint: { url: H, channel: H } })
      .expect(400);
    expect(body.message).to.equal("Hidden values can't be saved: endpoint.channel. Leave hidden fields out.");
  });

  it('refuses an Author’s create that sends a hidden value, since nothing is stored to restore it from', async () => {
    const { subscriberId, integrationIdentifier } = await seedCredentials();
    await signInAsAuthor(session);

    const { body: endpoint } = await session.testAgent
      .post('/v1/channel-endpoints')
      .send({ integrationIdentifier, subscriberId, type: ENDPOINT_TYPES.WEBHOOK, endpoint: { url: H } })
      .expect(400);
    expect(endpoint.message).to.equal("Hidden values can't be saved: endpoint.url. Leave hidden fields out.");

    const { body: connection } = await session.testAgent
      .post('/v1/channel-connections')
      .send({ integrationIdentifier, subscriberId, workspace: { id: 'T9' }, auth: { accessToken: H } })
      .expect(400);
    expect(connection.message).to.equal("Hidden values can't be saved: auth.accessToken. Leave hidden fields out.");
  });
});

/** Hide on without Subscriber details leaves an Author's view of channel credentials to the credentials mask. */
describe('Channel credentials under Hide and the credentials mask - /channel-endpoints #novu-v2', () => {
  useDataPrivacyEnv({ IS_INTEGRATION_CREDENTIALS_MASK_ENABLED: 'true' });
  let session: UserSession;

  beforeEach(async () => {
    session = await createSessionWithHide({ subscriber: false });
  });

  it('keeps the stored secrets when an Author saves back the masks they were shown', async () => {
    const integration = await createToolWebhookIntegration(session);
    const subscriber = await createSubscribersService(session).createSubscriber();
    const stored = { url: VALID_TOOL_WEBHOOK_URL, headers: { Authorization: 'Bearer maya-secret-token' } };
    const { body: created } = await session.testAgent
      .post('/v1/channel-endpoints')
      .send({
        integrationIdentifier: integration.identifier,
        subscriberId: subscriber.subscriberId,
        type: ENDPOINT_TYPES.TOOL_WEBHOOK,
        endpoint: stored,
      })
      .expect(201);
    const endpointId = created.data.identifier as string;
    await signInAsAuthor(session);

    const { body: read } = await session.testAgent.get(`/v1/channel-endpoints/${endpointId}`).expect(200);
    expect(read.data.endpoint).to.deep.include({
      url: maskSecret(stored.url),
      headers: { Authorization: maskSecret(stored.headers.Authorization) },
    });

    await session.testAgent
      .patch(`/v1/channel-endpoints/${endpointId}`)
      .send({ endpoint: read.data.endpoint })
      .expect(200);

    // The Owner sees masks too while the mask is on; an API key reads the stored secrets in full.
    const { body: apiKeyView } = await session.testAgent
      .get(`/v1/channel-endpoints/${endpointId}`)
      .set('Authorization', apiKeyHeader(session))
      .expect(200);
    expect(apiKeyView.data.endpoint).to.deep.include(stored);
  });
});

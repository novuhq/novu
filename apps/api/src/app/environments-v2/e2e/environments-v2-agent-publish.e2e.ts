import { AgentIntegrationRepository, AgentRepository, EnvironmentRepository, IntegrationRepository } from '@novu/dal';
import { ChannelTypeEnum, ChatProviderIdEnum, EmailProviderIdEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

const SEEDED_SLACK_IDENTIFIER = 'slack';

describe('Agent Promotion - /v2/environments/:targetEnvironmentId/publish (POST) #novu-v2', () => {
  let session: UserSession;
  let previousAgentsFlag: string | undefined;

  const environmentRepository = new EnvironmentRepository();
  const agentRepository = new AgentRepository();
  const agentIntegrationRepository = new AgentIntegrationRepository();
  const integrationRepository = new IntegrationRepository();

  before(() => {
    previousAgentsFlag = process.env.IS_CONVERSATIONAL_AGENTS_ENABLED;
    process.env.IS_CONVERSATIONAL_AGENTS_ENABLED = 'true';
  });

  after(() => {
    process.env.IS_CONVERSATIONAL_AGENTS_ENABLED = previousAgentsFlag;
  });

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  async function getProductionEnvironment() {
    const prodEnv = await environmentRepository.findOne({
      _parentId: session.environment._id,
      _organizationId: session.organization._id,
    });

    if (!prodEnv) throw new Error('Production environment not found');

    return prodEnv;
  }

  async function publish(prodEnvId: string) {
    return session.testAgent.post(`/v2/environments/${prodEnvId}/publish`).send({}).expect(200);
  }

  async function getDiff(prodEnvId: string) {
    return session.testAgent.post(`/v2/environments/${prodEnvId}/diff`).send({}).expect(200);
  }

  async function getDevIntegration() {
    const integrations = (await session.testAgent.get('/v1/integrations')).body.data as Array<{
      _id: string;
      identifier: string;
      channel: string;
      providerId: string;
    }>;

    const integration = integrations.find(
      (i) => i.channel === ChannelTypeEnum.EMAIL && i.providerId === EmailProviderIdEnum.SendGrid
    );

    if (!integration) throw new Error('Seeded SendGrid integration not found');

    return integration;
  }

  async function createDevOnlySlackIntegration(identifier: string) {
    return integrationRepository.create({
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      name: identifier,
      identifier,
      credentials: {},
      active: true,
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
    });
  }

  async function linkChannel(agentIdentifier: string, integrationIdentifier: string) {
    await session.testAgent
      .post(`/v1/agents/${encodeURIComponent(agentIdentifier)}/integrations`)
      .send({ integrationIdentifier })
      .expect(201);
  }

  async function unlinkChannel(agentIdentifier: string, integrationId: string) {
    const agent = await agentRepository.findOne(
      {
        identifier: agentIdentifier,
        _environmentId: session.environment._id,
        _organizationId: session.organization._id,
      },
      ['_id']
    );
    const link = await agentIntegrationRepository.findOne(
      {
        _agentId: agent!._id,
        _integrationId: integrationId,
        _environmentId: session.environment._id,
        _organizationId: session.organization._id,
      },
      ['_id']
    );

    await session.testAgent
      .delete(`/v1/agents/${encodeURIComponent(agentIdentifier)}/integrations/${link!._id}`)
      .expect(204);
  }

  async function prodChannelsOf(agentIdentifier: string, prodEnvId: string) {
    const prodAgent = await agentRepository.findOne(
      { identifier: agentIdentifier, _environmentId: prodEnvId, _organizationId: session.organization._id },
      ['_id']
    );
    const links = await agentIntegrationRepository.find(
      { _agentId: prodAgent!._id, _environmentId: prodEnvId, _organizationId: session.organization._id },
      ['_integrationId']
    );

    return integrationRepository.find({
      _id: { $in: links.map((link) => link._integrationId) },
      _environmentId: prodEnvId,
      _organizationId: session.organization._id,
    });
  }

  it('should promote agent to prod as inactive, creating an empty integration for a channel prod lacks', async () => {
    const identifier = `e2e-promote-fresh-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();
    const devChannel = await createDevOnlySlackIntegration(`${identifier}-slack`);

    await session.testAgent.post('/v1/agents').send({ name: 'Promote Agent', identifier });
    await linkChannel(identifier, devChannel.identifier);

    await publish(prodEnv._id);

    const prodAgent = await agentRepository.findOne(
      { identifier, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      '*'
    );

    expect(prodAgent, 'prod agent should exist').to.exist;
    expect(prodAgent!.active, 'prod agent should start inactive').to.equal(false);

    const prodLinks = await agentIntegrationRepository.find(
      { _agentId: prodAgent!._id, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      '*'
    );

    expect(prodLinks.length, 'one integration link in prod').to.equal(1);
    expect(prodLinks[0].connectedAt, 'link connectedAt should be null').to.equal(null);

    const prodIntegration = await integrationRepository.findOne({
      _id: prodLinks[0]._integrationId,
      _environmentId: prodEnv._id,
      _organizationId: session.organization._id,
    });

    expect(prodIntegration, 'placeholder integration should exist').to.exist;
    expect(prodIntegration!.identifier).to.equal(devChannel.identifier);
    expect(prodIntegration!.providerId).to.equal(ChatProviderIdEnum.Slack);
    expect(prodIntegration!.credentials ?? {}, 'prod never receives dev credentials').to.deep.equal({});
  });

  it('should link the integration prod already has with the same identifier on first publish', async () => {
    const identifier = `e2e-promote-existing-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();
    const devIntegration = await getDevIntegration();
    const prodIntegration = await integrationRepository.findOne({
      identifier: devIntegration.identifier,
      _environmentId: prodEnv._id,
      _organizationId: session.organization._id,
    });

    await session.testAgent.post('/v1/agents').send({ name: 'Existing Channel Agent', identifier });
    await linkChannel(identifier, devIntegration.identifier);
    await publish(prodEnv._id);

    const prodChannels = await prodChannelsOf(identifier, prodEnv._id);

    expect(prodChannels.map((integration) => integration._id)).to.deep.equal([prodIntegration!._id]);
  });

  it('should include unpromoted agent in diff result as added', async () => {
    const identifier = `e2e-promote-diff-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();

    await session.testAgent.post('/v1/agents').send({ name: 'Diff Agent', identifier });

    const { body } = await getDiff(prodEnv._id);
    const agentDiff = body.data.resources.find(
      (r: { resourceType: string; sourceResource?: { id: string } }) =>
        r.resourceType === 'agent' && r.sourceResource?.id === identifier
    );

    expect(agentDiff, 'agent should appear in diff').to.exist;
    expect(agentDiff.changes[0].action).to.equal('added');
    expect(agentDiff.summary.added).to.equal(1);
  });

  it('should not create duplicate placeholder integrations when promoted twice without changes', async () => {
    const identifier = `e2e-promote-idem-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();
    const devIntegration = await getDevIntegration();

    await session.testAgent.post('/v1/agents').send({ name: 'Idempotent Agent', identifier });
    await session.testAgent
      .post(`/v1/agents/${encodeURIComponent(identifier)}/integrations`)
      .send({ integrationIdentifier: devIntegration.identifier });

    await publish(prodEnv._id);
    await publish(prodEnv._id);

    const prodAgent = await agentRepository.findOne(
      { identifier, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      ['_id']
    );

    const prodLinks = await agentIntegrationRepository.find(
      { _agentId: prodAgent!._id, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      ['_id']
    );

    expect(prodLinks.length, 'still exactly one link in prod after two publishes').to.equal(1);
  });

  it('should propagate metadata changes without resetting active state', async () => {
    const identifier = `e2e-promote-meta-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();

    await session.testAgent.post('/v1/agents').send({ name: 'Meta Agent', identifier });
    await publish(prodEnv._id);

    await session.switchToProdEnvironment();
    await session.testAgent.patch(`/v1/agents/${encodeURIComponent(identifier)}`).send({ active: true });
    await session.switchToDevEnvironment();

    await session.testAgent.patch(`/v1/agents/${encodeURIComponent(identifier)}`).send({ name: 'Meta Agent Updated' });
    await publish(prodEnv._id);

    const prodAgent = await agentRepository.findOne(
      { identifier, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      '*'
    );

    expect(prodAgent!.name).to.equal('Meta Agent Updated');
    expect(prodAgent!.active, 'active state must not be reset by re-promotion').to.equal(true);
  });

  it('should remove agent from prod when it is deleted in dev and re-published', async () => {
    const identifier = `e2e-promote-del-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();

    await session.testAgent.post('/v1/agents').send({ name: 'Delete Agent', identifier });
    await publish(prodEnv._id);

    const afterFirstPublish = await agentRepository.findOne(
      { identifier, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      ['_id']
    );

    expect(afterFirstPublish, 'agent should exist in prod after first publish').to.exist;

    await session.testAgent.delete(`/v1/agents/${encodeURIComponent(identifier)}`);
    await publish(prodEnv._id);

    const afterDelete = await agentRepository.findOne(
      { identifier, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      ['_id']
    );

    expect(afterDelete, 'agent should be gone from prod after dev deletion + re-publish').to.equal(null);
  });

  it('should reject adding and removing integrations in production environment', async () => {
    const identifier = `e2e-prodguard-int-${Date.now()}`;
    const devIntegration = await getDevIntegration();

    await session.testAgent.post('/v1/agents').send({ name: 'Guard Integration Agent', identifier });
    await session.testAgent
      .post(`/v1/agents/${encodeURIComponent(identifier)}/integrations`)
      .send({ integrationIdentifier: devIntegration.identifier });

    const prodEnv = await getProductionEnvironment();
    await publish(prodEnv._id);

    await session.switchToProdEnvironment();

    const addRes = await session.testAgent
      .post(`/v1/agents/${encodeURIComponent(identifier)}/integrations`)
      .send({ integrationIdentifier: devIntegration.identifier });

    expect(addRes.status, 'POST integrations should be 403 in prod').to.equal(403);

    const prodAgent = await agentRepository.findOne(
      { identifier, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      ['_id']
    );

    const prodLinks = await agentIntegrationRepository.find(
      {
        _agentId: prodAgent!._id,
        _environmentId: prodEnv._id,
        _organizationId: session.organization._id,
      },
      ['_id']
    );
    const linkId = prodLinks[0]?._id;

    expect(linkId, 'prod agent should have a promoted integration link').to.exist;

    const removeRes = await session.testAgent.delete(
      `/v1/agents/${encodeURIComponent(identifier)}/integrations/${linkId}`
    );

    expect(removeRes.status, 'DELETE integrations should be 403 in prod').to.equal(403);
  });

  it('should show and publish a channel swap on an agent that is already in prod', async () => {
    const identifier = `e2e-promote-swap-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();
    const firstChannel = await createDevOnlySlackIntegration(`${identifier}-slack`);

    await session.testAgent.post('/v1/agents').send({ name: 'Swap Agent', identifier });
    await linkChannel(identifier, firstChannel.identifier);
    await publish(prodEnv._id);

    const prodSlack = await integrationRepository.findOne({
      identifier: SEEDED_SLACK_IDENTIFIER,
      _environmentId: prodEnv._id,
      _organizationId: session.organization._id,
    });
    await unlinkChannel(identifier, firstChannel._id);
    await linkChannel(identifier, SEEDED_SLACK_IDENTIFIER);

    const { body } = await getDiff(prodEnv._id);
    const agentDiff = body.data.resources.find(
      (r: { resourceType: string; sourceResource?: { id: string } }) =>
        r.resourceType === 'agent' && r.sourceResource?.id === identifier
    );

    expect(agentDiff, 'a channel-only change should appear in the diff').to.exist;

    await publish(prodEnv._id);

    const prodChannels = await prodChannelsOf(identifier, prodEnv._id);

    expect(prodChannels.map((integration) => integration._id)).to.deep.equal([prodSlack!._id]);

    const prodSlackCount = await integrationRepository.count({
      identifier: SEEDED_SLACK_IDENTIFIER,
      _environmentId: prodEnv._id,
      _organizationId: session.organization._id,
    });

    expect(prodSlackCount, 'publish must reuse the existing prod integration, not duplicate it').to.equal(1);

    const firstChannelProdCopy = await integrationRepository.findOne({
      identifier: firstChannel.identifier,
      _environmentId: prodEnv._id,
      _organizationId: session.organization._id,
    });

    expect(firstChannelProdCopy, 'unlinking in dev must not delete the prod integration').to.exist;
  });

  it('should keep a prod channel whose integration identifier does not exist in dev', async () => {
    const identifier = `e2e-promote-prod-only-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();
    const devChannel = await createDevOnlySlackIntegration(`${identifier}-dev`);

    await session.testAgent.post('/v1/agents').send({ name: 'Prod Only Agent', identifier });
    await linkChannel(identifier, devChannel.identifier);
    await publish(prodEnv._id);

    // A channel wired up in prod only, the way an inbound-webhook heal or a quick setup links one.
    const prodAgent = await agentRepository.findOne(
      { identifier, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      ['_id']
    );
    const prodOnly = await integrationRepository.create({
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      name: `${identifier}-prod`,
      identifier: `${identifier}-prod`,
      credentials: {},
      active: true,
      _environmentId: prodEnv._id,
      _organizationId: session.organization._id,
    });
    await agentIntegrationRepository.createOrReviveLink({
      agentId: prodAgent!._id,
      integrationId: prodOnly._id,
      environmentId: prodEnv._id,
      organizationId: session.organization._id,
    });

    const { body } = await getDiff(prodEnv._id);
    const agentDiff = body.data.resources.find(
      (r: { resourceType: string; sourceResource?: { id: string } }) =>
        r.resourceType === 'agent' && r.sourceResource?.id === identifier
    );

    expect(agentDiff, 'a prod-only channel is not a change to publish').to.equal(undefined);

    await session.testAgent.patch(`/v1/agents/${encodeURIComponent(identifier)}`).send({ name: 'Prod Only Agent 2' });
    await publish(prodEnv._id);

    const prodChannels = await prodChannelsOf(identifier, prodEnv._id);

    expect(prodChannels.map((integration) => integration.identifier).sort()).to.deep.equal(
      [devChannel.identifier, prodOnly.identifier].sort()
    );
  });

  it('should keep the prod channel when its integration identifier is renamed in dev', async () => {
    const identifier = `e2e-promote-rename-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();
    const devChannel = await createDevOnlySlackIntegration(`${identifier}-slack`);

    await session.testAgent.post('/v1/agents').send({ name: 'Rename Agent', identifier });
    await linkChannel(identifier, devChannel.identifier);
    await publish(prodEnv._id);

    await session.testAgent
      .put(`/v1/integrations/${devChannel._id}`)
      .send({ identifier: `${identifier}-renamed` })
      .expect(200);
    await publish(prodEnv._id);

    const prodChannels = await prodChannelsOf(identifier, prodEnv._id);

    expect(prodChannels.map((integration) => integration.identifier).sort()).to.deep.equal(
      [devChannel.identifier, `${identifier}-renamed`].sort()
    );
  });

  it('should unlink a prod channel whose dev integration was deleted', async () => {
    const identifier = `e2e-promote-deleted-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();
    const devChannel = await createDevOnlySlackIntegration(`${identifier}-slack`);

    await session.testAgent.post('/v1/agents').send({ name: 'Deleted Channel Agent', identifier });
    await linkChannel(identifier, devChannel.identifier);
    await publish(prodEnv._id);

    await session.testAgent.delete(`/v1/integrations/${devChannel._id}`).expect(200);

    const { body } = await getDiff(prodEnv._id);
    const agentDiff = body.data.resources.find(
      (r: { resourceType: string; sourceResource?: { id: string } }) =>
        r.resourceType === 'agent' && r.sourceResource?.id === identifier
    );

    expect(agentDiff, 'removing the channel in dev is a change to publish').to.exist;

    await publish(prodEnv._id);

    expect(await prodChannelsOf(identifier, prodEnv._id)).to.deep.equal([]);
  });

  it('should reject a publish when an already linked identifier changed provider in dev', async () => {
    const identifier = `e2e-promote-provider-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();
    const devChannel = await createDevOnlySlackIntegration(`${identifier}-chat`);

    await session.testAgent.post('/v1/agents').send({ name: 'Provider Change Agent', identifier });
    await linkChannel(identifier, devChannel.identifier);
    await publish(prodEnv._id);

    await session.testAgent.delete(`/v1/integrations/${devChannel._id}`).expect(200);
    await integrationRepository.create({
      providerId: ChatProviderIdEnum.Discord,
      channel: ChannelTypeEnum.CHAT,
      name: devChannel.identifier,
      identifier: devChannel.identifier,
      credentials: {},
      active: true,
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
    });
    await linkChannel(identifier, devChannel.identifier);

    const res = await session.testAgent.post(`/v2/environments/${prodEnv._id}/publish`).send({});

    expect(res.status).to.equal(409);
  });

  it('should hand a Telegram bot over to the replacement agent when only the replacement is published', async () => {
    const stamp = Date.now();
    const oldAgent = `e2e-tg-old-${stamp}`;
    const newAgent = `e2e-tg-new-${stamp}`;
    const prodEnv = await getProductionEnvironment();
    const bot = await integrationRepository.create({
      providerId: ChatProviderIdEnum.Telegram,
      channel: ChannelTypeEnum.CHAT,
      name: `tg-${stamp}`,
      identifier: `tg-${stamp}`,
      credentials: {},
      active: true,
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
    });

    await session.testAgent.post('/v1/agents').send({ name: 'Old Bot Owner', identifier: oldAgent });
    await linkChannel(oldAgent, bot.identifier);
    await publish(prodEnv._id);

    await session.testAgent.delete(`/v1/agents/${encodeURIComponent(oldAgent)}`);
    await session.testAgent.post('/v1/agents').send({ name: 'New Bot Owner', identifier: newAgent });
    await linkChannel(newAgent, bot.identifier);
    await session.testAgent
      .post(`/v2/environments/${prodEnv._id}/publish`)
      .send({ resources: [{ resourceType: 'agent', resourceId: newAgent }] })
      .expect(200);

    const prodBot = await integrationRepository.findOne({
      identifier: bot.identifier,
      _environmentId: prodEnv._id,
      _organizationId: session.organization._id,
    });
    const owners = await agentIntegrationRepository.find(
      { _integrationId: prodBot!._id, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      ['_agentId']
    );
    const newProdAgent = await agentRepository.findOne(
      { identifier: newAgent, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      ['_id']
    );

    expect(owners.map((owner) => owner._agentId)).to.deep.equal([newProdAgent!._id]);
  });

  it('should reject a publish when the prod integration with the same identifier uses another provider', async () => {
    const identifier = `e2e-promote-mismatch-${Date.now()}`;
    const prodEnv = await getProductionEnvironment();
    const devChannel = await createDevOnlySlackIntegration(`${identifier}-chat`);

    await integrationRepository.create({
      providerId: ChatProviderIdEnum.Discord,
      channel: ChannelTypeEnum.CHAT,
      name: devChannel.identifier,
      identifier: devChannel.identifier,
      credentials: {},
      active: true,
      _environmentId: prodEnv._id,
      _organizationId: session.organization._id,
    });

    await session.testAgent.post('/v1/agents').send({ name: 'Mismatch Agent', identifier });
    await linkChannel(identifier, devChannel.identifier);

    const res = await session.testAgent.post(`/v2/environments/${prodEnv._id}/publish`).send({});

    expect(res.status).to.equal(409);

    const prodAgent = await agentRepository.findOne(
      { identifier, _environmentId: prodEnv._id, _organizationId: session.organization._id },
      ['_id']
    );

    expect(prodAgent, 'a refused publish writes nothing to prod').to.equal(null);
  });
});

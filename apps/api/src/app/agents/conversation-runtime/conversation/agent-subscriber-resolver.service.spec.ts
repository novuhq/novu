import { AGENT_PLATFORM_PROVISION_SOURCE, AGENT_PROVISION_DATA_KEYS } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { AgentSubscriberResolver, BotAuthorSkippedError } from './agent-subscriber-resolver.service';

const DUPLICATE_KEY_ERROR = Object.assign(new Error('duplicate key'), { code: 11000 });

describe('AgentSubscriberResolver', () => {
  const baseLookupParams = {
    environmentId: 'env-1',
    organizationId: 'org-1',
    integrationIdentifier: 'integration-main',
  };

  const baseProvisionParams = {
    ...baseLookupParams,
    agentIdentifier: 'agent-test',
    authorFullName: 'Alice Smith',
    authorUserName: 'alice',
    authorIsBot: false,
  };

  function makeResolver(
    overrides: {
      findByPlatformIdentity?: sinon.SinonStub;
      findEndpoints?: sinon.SinonStub;
      findConnections?: sinon.SinonStub;
      findConnection?: sinon.SinonStub;
      findBySubscriberId?: sinon.SinonStub;
      findByPhone?: sinon.SinonStub;
      findByEmail?: sinon.SinonStub;
      find?: sinon.SinonStub;
      createOrUpdateSubscriberExecute?: sinon.SinonStub;
      createChannelEndpointExecute?: sinon.SinonStub;
      subscriberDelete?: sinon.SinonStub;
      trackAnalytics?: sinon.SinonStub;
      adoptPhantomsInto?: sinon.SinonStub;
      findContactsByEmailAddress?: sinon.SinonStub;
      findAgent?: sinon.SinonStub;
    } = {}
  ) {
    const channelEndpointRepository = {
      findByPlatformIdentity: overrides.findByPlatformIdentity ?? sinon.stub().resolves(null),
      find: overrides.findEndpoints ?? sinon.stub().resolves([]),
    };
    const subscriberRepository = {
      findByPhone: overrides.findByPhone ?? sinon.stub().resolves([]),
      findBySubscriberId: overrides.findBySubscriberId ?? sinon.stub().resolves(null),
      findByEmail: overrides.findByEmail ?? sinon.stub().resolves([]),
      find: overrides.find ?? sinon.stub().resolves([]),
      delete: overrides.subscriberDelete ?? sinon.stub().resolves(undefined),
    };
    const createOrUpdateSubscriber = {
      execute: overrides.createOrUpdateSubscriberExecute ?? sinon.stub().resolves(undefined),
    };
    const createChannelEndpoint = {
      execute: overrides.createChannelEndpointExecute ?? sinon.stub().resolves(undefined),
    };
    const analyticsService = {
      track: overrides.trackAnalytics ?? sinon.stub(),
    };
    const adoptionService = {
      adoptPhantomsInto: overrides.adoptPhantomsInto ?? sinon.stub().resolves(undefined),
    };
    const logger = {
      setContext: sinon.stub(),
      warn: sinon.stub(),
      error: sinon.stub(),
      debug: sinon.stub(),
      info: sinon.stub(),
    };
    const humanContactRepository = {
      findContactsByEmailAddress: overrides.findContactsByEmailAddress ?? sinon.stub().resolves([]),
    };
    const agentRepository = {
      findOne: overrides.findAgent ?? sinon.stub().resolves(null),
    };
    const channelConnectionRepository = {
      find: overrides.findConnections ?? sinon.stub().resolves([]),
      findOne: overrides.findConnection ?? sinon.stub().resolves(null),
      buildContextExactMatchQuery: (contextKeys: string[]) => ({ contextKeys }),
    };

    const resolver = new AgentSubscriberResolver(
      channelEndpointRepository as any,
      subscriberRepository as any,
      createOrUpdateSubscriber as any,
      createChannelEndpoint as any,
      analyticsService as any,
      adoptionService as any,
      logger as any,
      humanContactRepository as any,
      agentRepository as any,
      channelConnectionRepository as any
    );

    return {
      resolver,
      channelEndpointRepository,
      subscriberRepository,
      createOrUpdateSubscriber,
      createChannelEndpoint,
      analyticsService,
      adoptionService,
      logger,
      humanContactRepository,
      agentRepository,
      channelConnectionRepository,
    };
  }

  describe('resolveSubscriber — an Agent Inbox relay on WhatsApp', () => {
    const PROVED = {
      subscriberId: 'ada',
      type: 'phone',
      providerId: 'whatsapp-business',
      endpoint: { phoneNumber: '+15551234567', provedAt: '2026-11-01T10:00:00.000Z' },
    };

    function relayLookup(platformUserId = '15551234567') {
      return {
        ...baseLookupParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId,
        isHumanRelay: true,
      };
    }

    it('resolves the sender to whoever proved their number on this business number', async () => {
      const { resolver, channelEndpointRepository, subscriberRepository } = makeResolver({
        findEndpoints: sinon.stub().resolves([PROVED]),
      });

      expect(await resolver.resolveSubscriber(relayLookup())).to.deep.equal({
        outcome: 'resolved',
        subscriberId: 'ada',
      });
      expect(channelEndpointRepository.find.firstCall.args[0]).to.deep.equal({
        _environmentId: 'env-1',
        _organizationId: 'org-1',
        integrationIdentifier: 'integration-main',
        type: 'phone',
        'endpoint.phoneNumber': '+15551234567',
      });
      expect(subscriberRepository.findByPhone.called).to.equal(false);
    });

    it('reads a number without proof, or only on a profile, as a stranger', async () => {
      const unproved = makeResolver({
        findEndpoints: sinon.stub().resolves([{ ...PROVED, endpoint: { phoneNumber: '+15551234567' } }]),
      });
      expect(await unproved.resolver.resolveSubscriber(relayLookup())).to.deep.equal({ outcome: 'not_found' });

      const profileOnly = makeResolver({ findByPhone: sinon.stub().resolves([{ subscriberId: 'sub-1' }]) });
      expect(await profileOnly.resolver.resolveSubscriber(relayLookup())).to.deep.equal({ outcome: 'not_found' });
      expect(profileOnly.subscriberRepository.findByPhone.called).to.equal(false);
    });

    it('finds the proved contact even when an unproved endpoint shares the number', async () => {
      const { resolver } = makeResolver({
        findEndpoints: sinon
          .stub()
          .resolves([{ ...PROVED, subscriberId: 'planted', endpoint: { phoneNumber: '+15551234567' } }, PROVED]),
      });

      expect(await resolver.resolveSubscriber(relayLookup())).to.deep.equal({
        outcome: 'resolved',
        subscriberId: 'ada',
      });
    });

    it('cannot read a sender without a usable number', async () => {
      const { resolver } = makeResolver();

      expect(await resolver.resolveSubscriber(relayLookup('not-a-number'))).to.deep.equal({
        outcome: 'invalid_identity',
      });
    });

    it('still resolves other agents’ WhatsApp senders by their profile phone', async () => {
      const { resolver, channelEndpointRepository } = makeResolver({
        findByPhone: sinon.stub().resolves([{ subscriberId: 'sub-1' }]),
      });

      const result = await resolver.resolveSubscriber({ ...relayLookup(), isHumanRelay: false });

      expect(result).to.include({ subscriberId: 'sub-1' });
      expect(channelEndpointRepository.find.called).to.equal(false);
    });
  });

  describe('resolveSubscriber — WhatsApp phone resolution', () => {
    it('resolves when inbound phone has no + and subscriber has +', async () => {
      const { resolver, subscriberRepository, channelEndpointRepository } = makeResolver({
        findByPhone: sinon.stub().resolves([{ subscriberId: 'sub-1' }]),
      });

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: '972541111111',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-1' });
      expect(
        subscriberRepository.findByPhone.calledOnceWith(
          'env-1',
          'org-1',
          ['+972541111111', '972541111111'],
          '^\\+?9\\D*7\\D*2\\D*5\\D*4\\D*1\\D*1\\D*1\\D*1\\D*1\\D*1\\D*1$'
        )
      ).to.equal(true);
      expect(channelEndpointRepository.findByPlatformIdentity.called).to.equal(false);
    });

    it('returns not_found when no subscriber matches', async () => {
      const { resolver } = makeResolver({ findByPhone: sinon.stub().resolves([]) });

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: '972541111111',
      });

      expect(result).to.deep.equal({ outcome: 'not_found' });
    });

    it('warns and returns first match when multiple customer-created subscribers share the phone', async () => {
      const { resolver, logger } = makeResolver({
        findByPhone: sinon.stub().resolves([
          { _id: 'mongo-1', subscriberId: 'sub-1', data: {} },
          { _id: 'mongo-2', subscriberId: 'sub-2', data: {} },
        ]),
      });

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: '972541111111',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-1' });
      expect(logger.warn.calledOnce).to.equal(true);
    });

    it('returns invalid_identity for empty platformUserId without DB call', async () => {
      const { resolver, subscriberRepository, channelEndpointRepository } = makeResolver();

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: '   ',
      });

      expect(result).to.deep.equal({ outcome: 'invalid_identity' });
      expect(subscriberRepository.findByPhone.called).to.equal(false);
      expect(channelEndpointRepository.findByPlatformIdentity.called).to.equal(false);
    });

    it('returns invalid_identity for an unparseable phone without DB call', async () => {
      const { resolver, subscriberRepository } = makeResolver();

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: 'not-a-phone',
      });

      expect(result).to.deep.equal({ outcome: 'invalid_identity' });
      expect(subscriberRepository.findByPhone.called).to.equal(false);
    });
  });

  describe('resolveSubscriber - WhatsApp adoption / prefer customer-created', () => {
    const realMatch = {
      _id: 'mongo-real',
      subscriberId: 'sub-real',
      phone: '+972541111111',
      data: {},
    };
    const phantomMatch = {
      _id: 'mongo-phantom',
      subscriberId: 'sub-phantom',
      phone: '+972541111111',
      data: { [AGENT_PROVISION_DATA_KEYS.source]: AGENT_PLATFORM_PROVISION_SOURCE },
    };

    it('prefers the customer-created subscriber and adopts the phantom on a dual match', async () => {
      const adoptPhantomsInto = sinon.stub().resolves(undefined);
      const { resolver } = makeResolver({
        findByPhone: sinon.stub().resolves([phantomMatch, realMatch]),
        adoptPhantomsInto,
      });

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: '+972541111111',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-real' });
      expect(adoptPhantomsInto.calledOnce).to.equal(true);
      const arg = adoptPhantomsInto.firstCall.args[0];
      expect(arg.real).to.deep.equal({ _id: 'mongo-real', subscriberId: 'sub-real' });
      expect(arg.phantoms).to.deep.equal([{ _id: 'mongo-phantom', subscriberId: 'sub-phantom' }]);
    });

    it('resolves to the phantom and does not adopt when no customer-created subscriber exists', async () => {
      const adoptPhantomsInto = sinon.stub().resolves(undefined);
      const { resolver } = makeResolver({
        findByPhone: sinon.stub().resolves([phantomMatch]),
        adoptPhantomsInto,
      });

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: '+972541111111',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-phantom' });
      expect(adoptPhantomsInto.called).to.equal(false);
    });
  });

  describe('resolveSubscriber — Email resolution', () => {
    it('resolves when subscriber.email matches inbound address (lowercased)', async () => {
      const { resolver, subscriberRepository } = makeResolver({
        findByEmail: sinon.stub().resolves([{ subscriberId: 'sub-email' }]),
      });

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: 'User@Example.com',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-email' });
      expect(subscriberRepository.findByEmail.calledOnceWith('env-1', 'org-1', 'user@example.com')).to.equal(true);
    });

    it('returns not_found when no subscriber matches', async () => {
      const { resolver } = makeResolver({ findByEmail: sinon.stub().resolves([]) });

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: 'unknown@example.com',
      });

      expect(result).to.deep.equal({ outcome: 'not_found' });
    });

    it('returns invalid_identity for invalid email without DB call', async () => {
      const { resolver, subscriberRepository } = makeResolver();

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: 'not-an-email',
      });

      expect(result).to.deep.equal({ outcome: 'invalid_identity' });
      expect(subscriberRepository.findByEmail.called).to.equal(false);
    });

    it('propagates lookup errors instead of flattening them to a miss', async () => {
      const lookupError = new Error('mongo timeout');
      const { resolver } = makeResolver({ findByEmail: sinon.stub().rejects(lookupError) });

      try {
        await resolver.resolveSubscriber({
          ...baseLookupParams,
          platform: AgentPlatformEnum.EMAIL,
          platformUserId: 'user@example.com',
        });
        expect.fail('Expected the lookup error to propagate');
      } catch (err) {
        expect(err).to.equal(lookupError);
      }
    });
  });

  describe('resolveSubscriber — Email adoption / prefer customer-created', () => {
    const realMatch = { _id: 'mongo-real', subscriberId: 'sub-real', email: 'user@example.com', data: {} };
    const phantomMatch = {
      _id: 'mongo-phantom',
      subscriberId: 'sub-phantom',
      email: 'user@example.com',
      data: { [AGENT_PROVISION_DATA_KEYS.source]: AGENT_PLATFORM_PROVISION_SOURCE },
    };

    it('prefers the customer-created subscriber and adopts the phantom on a dual match', async () => {
      const adoptPhantomsInto = sinon.stub().resolves(undefined);
      const { resolver } = makeResolver({
        findByEmail: sinon.stub().resolves([phantomMatch, realMatch]),
        adoptPhantomsInto,
      });

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: 'user@example.com',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-real' });
      expect(adoptPhantomsInto.calledOnce).to.equal(true);
      const arg = adoptPhantomsInto.firstCall.args[0];
      expect(arg.real).to.deep.equal({ _id: 'mongo-real', subscriberId: 'sub-real' });
      expect(arg.phantoms).to.deep.equal([{ _id: 'mongo-phantom', subscriberId: 'sub-phantom' }]);
    });

    it('resolves to the phantom and does not adopt when no customer-created subscriber exists', async () => {
      const adoptPhantomsInto = sinon.stub().resolves(undefined);
      const { resolver } = makeResolver({
        findByEmail: sinon.stub().resolves([phantomMatch]),
        adoptPhantomsInto,
      });

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: 'user@example.com',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-phantom' });
      expect(adoptPhantomsInto.called).to.equal(false);
    });

    it('resolves to the customer-created subscriber without adoption when no phantom exists', async () => {
      const adoptPhantomsInto = sinon.stub().resolves(undefined);
      const { resolver } = makeResolver({
        findByEmail: sinon.stub().resolves([realMatch]),
        adoptPhantomsInto,
      });

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: 'user@example.com',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-real' });
      expect(adoptPhantomsInto.called).to.equal(false);
    });
  });

  describe('provisionEmailSubscriber — lazy keyless demo provisioning', () => {
    it('creates a Subscriber with email + provenance and no ChannelEndpoint on a miss', async () => {
      const createOrUpdateSubscriberExecute = sinon.stub().resolves(undefined);
      const trackAnalytics = sinon.stub();
      const { resolver, createChannelEndpoint } = makeResolver({
        find: sinon.stub().resolves([]),
        createOrUpdateSubscriberExecute,
        trackAnalytics,
      });

      const result = await resolver.provisionEmailSubscriber({
        ...baseLookupParams,
        agentIdentifier: 'agent-test',
        email: 'User@Example.com',
      });

      expect(result)
        .to.be.a('string')
        .and.to.match(/^sub_ap_/);
      expect(createOrUpdateSubscriberExecute.calledOnce).to.equal(true);

      const command = createOrUpdateSubscriberExecute.firstCall.args[0];
      expect(command.email).to.equal('user@example.com');
      expect(command.data[AGENT_PROVISION_DATA_KEYS.source]).to.equal(AGENT_PLATFORM_PROVISION_SOURCE);
      expect(command.data[AGENT_PROVISION_DATA_KEYS.platform]).to.equal(AgentPlatformEnum.EMAIL);
      expect(command.data[AGENT_PROVISION_DATA_KEYS.platformUserId]).to.equal('user@example.com');

      // Email identity lives on Subscriber.email — no ChannelEndpoint is written.
      expect(createChannelEndpoint.execute.called).to.equal(false);
      expect(trackAnalytics.calledOnce).to.equal(true);
    });

    it('returns an existing agent-provisioned subscriber without creating a new row', async () => {
      const createOrUpdateSubscriberExecute = sinon.stub().resolves(undefined);
      const find = sinon.stub().resolves([{ subscriberId: 'sub-existing' }]);
      const { resolver } = makeResolver({
        find,
        createOrUpdateSubscriberExecute,
      });

      const result = await resolver.provisionEmailSubscriber({
        ...baseLookupParams,
        agentIdentifier: 'agent-test',
        email: 'existing@example.com',
      });

      expect(result).to.equal('sub-existing');
      expect(createOrUpdateSubscriberExecute.called).to.equal(false);
      expect(find.calledOnce).to.equal(true);

      const query = find.firstCall.args[0];
      expect(query.email.$regex.test('Existing@Example.COM')).to.equal(true);
      expect(query.email.$regex.test('xexisting@example.com')).to.equal(false);
      expect(query.email.$regex.test('existing@example.com.x')).to.equal(false);
      expect(query[`data.${AGENT_PROVISION_DATA_KEYS.source}`]).to.equal(AGENT_PLATFORM_PROVISION_SOURCE);
    });

    it('is idempotent — the same email yields the same deterministic subscriberId', async () => {
      const { resolver } = makeResolver({ find: sinon.stub().resolves([]) });

      const first = await resolver.provisionEmailSubscriber({
        ...baseLookupParams,
        agentIdentifier: 'agent-test',
        email: 'user@example.com',
      });
      const second = await resolver.provisionEmailSubscriber({
        ...baseLookupParams,
        agentIdentifier: 'agent-test',
        email: 'USER@example.com',
      });

      expect(first).to.equal(second);
    });

    it('returns null for an invalid address without writing anything', async () => {
      const createOrUpdateSubscriberExecute = sinon.stub().resolves(undefined);
      const { resolver, subscriberRepository } = makeResolver({ createOrUpdateSubscriberExecute });

      const result = await resolver.provisionEmailSubscriber({
        ...baseLookupParams,
        agentIdentifier: 'agent-test',
        email: 'not-an-email',
      });

      expect(result).to.equal(null);
      expect(subscriberRepository.findByEmail.called).to.equal(false);
      expect(createOrUpdateSubscriberExecute.called).to.equal(false);
    });
  });

  describe('resolveSubscriber — channel endpoint resolution', () => {
    it('resolves Slack via channel endpoints', async () => {
      const { resolver, channelEndpointRepository } = makeResolver({
        findByPlatformIdentity: sinon.stub().resolves({ subscriberId: 'sub-slack' }),
      });

      const result = await resolver.resolveSubscriber({
        ...baseLookupParams,
        platform: AgentPlatformEnum.SLACK,
        platformUserId: 'U_LINKED',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-slack' });
      expect(channelEndpointRepository.findByPlatformIdentity.calledOnce).to.equal(true);
    });
  });

  describe('resolveOrProvision — Slack happy path', () => {
    it('returns existing subscriber when channel endpoint already binds the platform identity', async () => {
      const { resolver, createOrUpdateSubscriber, createChannelEndpoint, analyticsService } = makeResolver({
        findByPlatformIdentity: sinon.stub().resolves({ subscriberId: 'sub-existing' }),
      });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.SLACK,
        platformUserId: 'U_EXISTING',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-existing' });
      expect(createOrUpdateSubscriber.execute.called).to.equal(false);
      expect(createChannelEndpoint.execute.called).to.equal(false);
      expect(analyticsService.track.called).to.equal(false);
    });

    it('creates a new Subscriber + ChannelEndpoint when the platform identity is unrecognised', async () => {
      const { resolver, createOrUpdateSubscriber, createChannelEndpoint, analyticsService } = makeResolver();

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.SLACK,
        platformUserId: 'U_NEW',
      });

      expect(result.outcome).to.equal('resolved');
      const subscriberId = result.outcome === 'resolved' ? result.subscriberId : '';
      expect(subscriberId).to.match(/^sub_ap_/);
      expect(createOrUpdateSubscriber.execute.calledOnce).to.equal(true);
      const subscriberCommand = createOrUpdateSubscriber.execute.firstCall.args[0];
      expect(subscriberCommand.subscriberId).to.equal(subscriberId);
      expect(subscriberCommand.firstName).to.equal('Alice Smith');
      expect(subscriberCommand.data).to.deep.include({
        [AGENT_PROVISION_DATA_KEYS.source]: AGENT_PLATFORM_PROVISION_SOURCE,
        [AGENT_PROVISION_DATA_KEYS.platform]: AgentPlatformEnum.SLACK,
        [AGENT_PROVISION_DATA_KEYS.platformUserId]: 'U_NEW',
        [AGENT_PROVISION_DATA_KEYS.agentIdentifier]: 'agent-test',
      });
      expect(typeof subscriberCommand.data[AGENT_PROVISION_DATA_KEYS.firstSeenAt]).to.equal('string');

      expect(createChannelEndpoint.execute.calledOnce).to.equal(true);
      const endpointCommand = createChannelEndpoint.execute.firstCall.args[0];
      expect(endpointCommand.subscriberId).to.equal(subscriberId);
      expect(endpointCommand.type).to.equal('slack_user');
      expect(endpointCommand.endpoint).to.deep.equal({ userId: 'U_NEW' });

      const trackedEvents = analyticsService.track.getCalls().map((call) => call.args[0]);
      expect(trackedEvents).to.deep.equal(['[Agent Platform] - Subscriber auto-provisioned']);
    });

    it('derives the same subscriberId across calls for the same platform identity tuple', async () => {
      const { resolver: r1, createOrUpdateSubscriber: u1 } = makeResolver();
      const { resolver: r2, createOrUpdateSubscriber: u2 } = makeResolver();

      const first = await r1.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.SLACK,
        platformUserId: 'U_DETERMINISTIC',
      });
      const second = await r2.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.SLACK,
        platformUserId: 'U_DETERMINISTIC',
      });

      expect(first).to.deep.equal(second);
      expect(u1.execute.firstCall.args[0].subscriberId).to.equal(u2.execute.firstCall.args[0].subscriberId);
    });

    it('falls back to authorUserName when authorFullName is missing', async () => {
      const { resolver, createOrUpdateSubscriber } = makeResolver();

      await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.SLACK,
        platformUserId: 'U_NEW',
        authorFullName: null,
      });

      const subscriberCommand = createOrUpdateSubscriber.execute.firstCall.args[0];
      expect(subscriberCommand.firstName).to.equal('alice');
    });
  });

  describe('resolveOrProvision — Teams mirrors Slack', () => {
    it('writes a ms_teams_user endpoint type when provisioning for Teams', async () => {
      const { resolver, createChannelEndpoint } = makeResolver();

      await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.TEAMS,
        platformUserId: 'teams-user-1',
      });

      expect(createChannelEndpoint.execute.firstCall.args[0].type).to.equal('ms_teams_user');
    });
  });

  describe('resolveOrProvision — bot author short-circuit', () => {
    it('throws BotAuthorSkippedError and writes nothing when authorIsBot is true', async () => {
      const { resolver, createOrUpdateSubscriber, createChannelEndpoint, analyticsService, channelEndpointRepository } =
        makeResolver();

      try {
        await resolver.resolveOrProvision({
          ...baseProvisionParams,
          platform: AgentPlatformEnum.SLACK,
          platformUserId: 'U_BOT',
          authorIsBot: true,
        });
        expect.fail('Expected BotAuthorSkippedError');
      } catch (err) {
        expect(err).to.be.instanceof(BotAuthorSkippedError);
      }

      // Bot check runs BEFORE the lookup so bot-authored messages never reach
      // the bridge — no DB lookups, no provisioning writes.
      expect(channelEndpointRepository.findByPlatformIdentity.called).to.equal(false);
      expect(createOrUpdateSubscriber.execute.called).to.equal(false);
      expect(createChannelEndpoint.execute.called).to.equal(false);
      const trackedEvents = analyticsService.track.getCalls().map((call) => call.args[0]);
      expect(trackedEvents).to.deep.equal(['[Agent Platform] - Bot author inbound skipped']);
    });

    it('rejects already-linked bot identities — bot check runs before the platform-identity lookup', async () => {
      const { resolver, channelEndpointRepository } = makeResolver({
        findByPlatformIdentity: sinon.stub().resolves({ subscriberId: 'sub-linked' }),
      });

      try {
        await resolver.resolveOrProvision({
          ...baseProvisionParams,
          platform: AgentPlatformEnum.SLACK,
          platformUserId: 'U_LINKED_BOT',
          authorIsBot: true,
        });
        expect.fail('Expected BotAuthorSkippedError even for an already-linked identity');
      } catch (err) {
        expect(err).to.be.instanceof(BotAuthorSkippedError);
      }

      expect(channelEndpointRepository.findByPlatformIdentity.called).to.equal(false);
    });
  });

  describe('resolveOrProvision — race-loser handling', () => {
    it('re-reads the winner ChannelEndpoint and returns its subscriberId on E11000', async () => {
      const winner = { subscriberId: 'sub-winner' };
      const findByPlatformIdentity = sinon.stub();
      findByPlatformIdentity.onFirstCall().resolves(null);
      findByPlatformIdentity.onSecondCall().resolves(winner);

      const { resolver, createChannelEndpoint, logger } = makeResolver({
        findByPlatformIdentity,
        createChannelEndpointExecute: sinon.stub().rejects(DUPLICATE_KEY_ERROR),
      });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.SLACK,
        platformUserId: 'U_RACE',
      });

      // Under deterministic subscriberIds the winner's id matches what we
      // would have generated locally, so returning the winner's row
      // converges every racer on a single `Subscriber` without leaving
      // orphan rows behind to log or clean up.
      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-winner' });
      expect(createChannelEndpoint.execute.calledOnce).to.equal(true);
      expect(findByPlatformIdentity.callCount).to.equal(2);

      const debugMessages = logger.debug.getCalls().map((call) => String(call.args[0]));
      expect(debugMessages.some((message) => message.includes('race loser'))).to.equal(true);
    });

    it('re-throws non-duplicate errors from createChannelEndpoint and rolls back the subscriber', async () => {
      const otherError = new Error('integration not found');
      const subscriberDelete = sinon.stub().resolves(undefined);
      const { resolver, subscriberRepository } = makeResolver({
        createChannelEndpointExecute: sinon.stub().rejects(otherError),
        subscriberDelete,
      });

      try {
        await resolver.resolveOrProvision({
          ...baseProvisionParams,
          platform: AgentPlatformEnum.SLACK,
          platformUserId: 'U_OTHER_ERR',
        });
        expect.fail('Expected the non-duplicate error to propagate');
      } catch (err) {
        expect(err).to.equal(otherError);
      }

      expect(subscriberRepository.delete.calledOnce).to.equal(true);
      expect(subscriberRepository.delete.firstCall.args[0].subscriberId).to.match(/^sub_ap_/);
      expect(subscriberRepository.delete.firstCall.args[0][`data.${AGENT_PROVISION_DATA_KEYS.source}`]).to.equal(
        AGENT_PLATFORM_PROVISION_SOURCE
      );
    });

    it('re-throws the original duplicate-key error when no winner row is visible after the race', async () => {
      const findByPlatformIdentity = sinon.stub().resolves(null);

      const { resolver } = makeResolver({
        findByPlatformIdentity,
        createChannelEndpointExecute: sinon.stub().rejects(DUPLICATE_KEY_ERROR),
      });

      try {
        await resolver.resolveOrProvision({
          ...baseProvisionParams,
          platform: AgentPlatformEnum.SLACK,
          platformUserId: 'U_NO_WINNER',
        });
        expect.fail('Expected the duplicate-key error to propagate when winner is missing');
      } catch (err) {
        expect(err).to.equal(DUPLICATE_KEY_ERROR);
      }
    });
  });

  describe('resolveOrProvision — open-access email', () => {
    it('returns an existing subscriber without provisioning', async () => {
      const { resolver, createOrUpdateSubscriber } = makeResolver({
        findByEmail: sinon.stub().resolves([{ _id: 'mongo-1', subscriberId: 'sub-known', data: {} }]),
      });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: 'known@example.com',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-known' });
      expect(createOrUpdateSubscriber.execute.called).to.equal(false);
    });

    it('resolves a declared human contact without provisioning', async () => {
      const createOrUpdateSubscriberExecute = sinon.stub().resolves(undefined);
      const findContactsByEmailAddress = sinon.stub().resolves([{ subscriberId: 'ada' }]);
      const { resolver } = makeResolver({
        findByEmail: sinon.stub().resolves([]),
        findAgent: sinon.stub().resolves({ _id: 'agent-1' }),
        findContactsByEmailAddress,
        createOrUpdateSubscriberExecute,
      });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: 'Ada@Acme.com',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'ada' });
      expect(createOrUpdateSubscriberExecute.called).to.equal(false);
      expect(findContactsByEmailAddress.calledOnceWith('env-1', 'agent-1', 'ada@acme.com')).to.equal(true);
    });

    it('provisions a phantom subscriber when the sender is unknown', async () => {
      const createOrUpdateSubscriberExecute = sinon.stub().resolves(undefined);
      const { resolver } = makeResolver({
        findByEmail: sinon.stub().resolves([]),
        find: sinon.stub().resolves([]),
        createOrUpdateSubscriberExecute,
      });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: 'newcomer@example.com',
      });

      expect(result.outcome).to.equal('resolved');
      expect(result.outcome === 'resolved' ? result.subscriberId : '').to.match(/^sub_ap_/);
      expect(createOrUpdateSubscriberExecute.calledOnce).to.equal(true);
    });

    it('soft-fails to an error outcome when provisioning throws', async () => {
      const provisionError = new Error('mongo down');
      const { resolver, logger } = makeResolver({
        findByEmail: sinon.stub().resolves([]),
        find: sinon.stub().resolves([]),
        createOrUpdateSubscriberExecute: sinon.stub().rejects(provisionError),
      });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: 'fail@example.com',
      });

      expect(result).to.deep.equal({ outcome: 'error', err: provisionError });
      expect(logger.warn.called).to.equal(true);
    });

    it('returns invalid_identity for an unusable address without provisioning', async () => {
      const createOrUpdateSubscriberExecute = sinon.stub().resolves(undefined);
      const { resolver } = makeResolver({ createOrUpdateSubscriberExecute });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: 'not-an-email',
      });

      expect(result).to.deep.equal({ outcome: 'invalid_identity' });
      expect(createOrUpdateSubscriberExecute.called).to.equal(false);
    });
  });

  describe('resolveOrProvision - open-access WhatsApp', () => {
    it('returns an existing subscriber without provisioning', async () => {
      const { resolver, createOrUpdateSubscriber } = makeResolver({
        findByPhone: sinon.stub().resolves([{ _id: 'mongo-1', subscriberId: 'sub-known', data: {} }]),
      });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: '+972541111111',
      });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-known' });
      expect(createOrUpdateSubscriber.execute.called).to.equal(false);
    });

    it('provisions a phantom subscriber when the sender is unknown', async () => {
      const createOrUpdateSubscriberExecute = sinon.stub().resolves(undefined);
      const trackAnalytics = sinon.stub();
      const { resolver, createChannelEndpoint } = makeResolver({
        findByPhone: sinon.stub().resolves([]),
        createOrUpdateSubscriberExecute,
        trackAnalytics,
      });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: '972541111111',
      });

      expect(result.outcome).to.equal('resolved');
      expect(result.outcome === 'resolved' ? result.subscriberId : '').to.match(/^sub_ap_/);
      expect(createOrUpdateSubscriberExecute.calledOnce).to.equal(true);
      const command = createOrUpdateSubscriberExecute.firstCall.args[0];
      expect(command.phone).to.equal('+972541111111');
      expect(command.data[AGENT_PROVISION_DATA_KEYS.platform]).to.equal(AgentPlatformEnum.WHATSAPP);
      expect(command.data[AGENT_PROVISION_DATA_KEYS.platformUserId]).to.equal('+972541111111');
      expect(createChannelEndpoint.execute.called).to.equal(false);
      expect(trackAnalytics.calledOnce).to.equal(true);
      expect(trackAnalytics.firstCall.args[0]).to.equal('[Agent Platform] - Subscriber auto-provisioned');
      expect(trackAnalytics.firstCall.args[2].platform).to.equal(AgentPlatformEnum.WHATSAPP);
    });

    it('soft-fails to an error outcome when provisioning throws', async () => {
      const provisionError = new Error('mongo down');
      const { resolver, logger } = makeResolver({
        findByPhone: sinon.stub().resolves([]),
        createOrUpdateSubscriberExecute: sinon.stub().rejects(provisionError),
      });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: '+972541111111',
      });

      expect(result).to.deep.equal({ outcome: 'error', err: provisionError });
      expect(logger.warn.called).to.equal(true);
    });

    it('returns invalid_identity for an unusable phone without provisioning', async () => {
      const createOrUpdateSubscriberExecute = sinon.stub().resolves(undefined);
      const { resolver } = makeResolver({ createOrUpdateSubscriberExecute });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: 'not-a-phone',
      });

      expect(result).to.deep.equal({ outcome: 'invalid_identity' });
      expect(createOrUpdateSubscriberExecute.called).to.equal(false);
    });
  });

  describe('resolveOrProvision - open-access Sendblue', () => {
    it('provisions a phantom subscriber when the sender is unknown', async () => {
      const createOrUpdateSubscriberExecute = sinon.stub().resolves(undefined);
      const trackAnalytics = sinon.stub();
      const { resolver, createChannelEndpoint } = makeResolver({
        findByPhone: sinon.stub().resolves([]),
        createOrUpdateSubscriberExecute,
        trackAnalytics,
      });

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.SENDBLUE,
        platformUserId: '15551234567',
      });

      expect(result.outcome).to.equal('resolved');
      expect(result.outcome === 'resolved' ? result.subscriberId : '').to.match(/^sub_ap_/);
      expect(createOrUpdateSubscriberExecute.calledOnce).to.equal(true);
      const command = createOrUpdateSubscriberExecute.firstCall.args[0];
      expect(command.phone).to.equal('+15551234567');
      expect(command.data[AGENT_PROVISION_DATA_KEYS.platform]).to.equal(AgentPlatformEnum.SENDBLUE);
      expect(createChannelEndpoint.execute.called).to.equal(false);
      expect(trackAnalytics.firstCall.args[2].platform).to.equal(AgentPlatformEnum.SENDBLUE);
    });
  });

  describe('resolveOrProvision — Telegram mirrors Slack/Teams', () => {
    it('creates a Subscriber + telegram_chat ChannelEndpoint when the chat identity is unrecognised', async () => {
      const { resolver, createOrUpdateSubscriber, createChannelEndpoint, analyticsService } = makeResolver();

      const result = await resolver.resolveOrProvision({
        ...baseProvisionParams,
        platform: AgentPlatformEnum.TELEGRAM,
        platformUserId: '777001',
      });

      expect(result.outcome).to.equal('resolved');
      const subscriberId = result.outcome === 'resolved' ? result.subscriberId : '';
      expect(subscriberId).to.match(/^sub_ap_/);
      expect(createOrUpdateSubscriber.execute.calledOnce).to.equal(true);
      expect(createOrUpdateSubscriber.execute.firstCall.args[0].data).to.deep.include({
        [AGENT_PROVISION_DATA_KEYS.source]: AGENT_PLATFORM_PROVISION_SOURCE,
        [AGENT_PROVISION_DATA_KEYS.platform]: AgentPlatformEnum.TELEGRAM,
        [AGENT_PROVISION_DATA_KEYS.platformUserId]: '777001',
      });

      expect(createChannelEndpoint.execute.calledOnce).to.equal(true);
      const endpointCommand = createChannelEndpoint.execute.firstCall.args[0];
      expect(endpointCommand.type).to.equal('telegram_chat');
      expect(endpointCommand.endpoint).to.deep.equal({ chatId: '777001' });

      const trackedEvents = analyticsService.track.getCalls().map((call) => call.args[0]);
      expect(trackedEvents).to.deep.equal(['[Agent Platform] - Subscriber auto-provisioned']);
    });
  });

  describe('resolveSubscriber — scoped to a Slack workspace', () => {
    const slackLookup = { ...baseLookupParams, platform: AgentPlatformEnum.SLACK, platformUserId: 'U1' };

    it('resolves a link under any connection of the workspace', async () => {
      const findEndpoints = sinon.stub().resolves([
        { subscriberId: 'sub-other-ws', connectionIdentifier: 'conn-b' },
        { subscriberId: 'sub-a2', connectionIdentifier: 'conn-a2' },
      ]);
      const findConnections = sinon.stub().resolves([{ identifier: 'conn-a2' }]);
      const { resolver } = makeResolver({ findEndpoints, findConnections });

      const result = await resolver.resolveSubscriber({ ...slackLookup, platformWorkspaceId: 'T-A' });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-a2' });
      expect(findEndpoints.firstCall.args[0]).to.deep.include({ _environmentId: 'env-1', 'endpoint.userId': 'U1' });
      expect(findConnections.firstCall.args[0]).to.deep.include({
        _organizationId: 'org-1',
        identifier: { $in: ['conn-b', 'conn-a2'] },
        'workspace.id': 'T-A',
      });
    });

    it('takes the link under the newest connection when the user is linked under several', async () => {
      const findEndpoints = sinon.stub().resolves([
        { subscriberId: 'sub-older', connectionIdentifier: 'conn-older' },
        { subscriberId: 'sub-newest', connectionIdentifier: 'conn-newest' },
      ]);
      const findConnections = sinon.stub().resolves([{ identifier: 'conn-newest' }, { identifier: 'conn-older' }]);
      const { resolver } = makeResolver({ findEndpoints, findConnections });

      const result = await resolver.resolveSubscriber({ ...slackLookup, platformWorkspaceId: 'T-A' });

      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: 'sub-newest' });
      expect(findConnections.firstCall.args[2]).to.deep.equal({ sort: { updatedAt: -1, _id: -1 } });
    });

    it('falls back to a link not tied to any workspace', async () => {
      const findEndpoints = sinon
        .stub()
        .resolves([{ subscriberId: 'sub-other-ws', connectionIdentifier: 'conn-b' }, { subscriberId: 'sub-any' }]);
      const { resolver } = makeResolver({ findEndpoints });

      expect(await resolver.resolveSubscriber({ ...slackLookup, platformWorkspaceId: 'T-A' })).to.deep.equal({
        outcome: 'resolved',
        subscriberId: 'sub-any',
      });
    });

    it('finds nothing when the user is linked only in another workspace', async () => {
      const findEndpoints = sinon.stub().resolves([{ subscriberId: 'sub-other-ws', connectionIdentifier: 'conn-b' }]);
      const { resolver } = makeResolver({ findEndpoints });

      expect(await resolver.resolveSubscriber({ ...slackLookup, platformWorkspaceId: 'T-A' })).to.deep.equal({
        outcome: 'not_found',
      });
    });

    it('accepts only links tied to no workspace when the event names none', async () => {
      const findEndpoints = sinon.stub().resolves([{ subscriberId: 'sub-a', connectionIdentifier: 'conn-a' }]);
      const { resolver, channelConnectionRepository } = makeResolver({ findEndpoints });

      expect(await resolver.resolveSubscriber({ ...slackLookup, platformWorkspaceId: null })).to.deep.equal({
        outcome: 'not_found',
      });
      expect(channelConnectionRepository.find.called).to.equal(false);
    });

    it('keeps the integration-wide lookup when no workspace is given', async () => {
      const findByPlatformIdentity = sinon.stub().resolves({ subscriberId: 'sub-a' });
      const { resolver, channelEndpointRepository } = makeResolver({ findByPlatformIdentity });

      expect(await resolver.resolveSubscriber(slackLookup)).to.deep.equal({
        outcome: 'resolved',
        subscriberId: 'sub-a',
      });
      expect(channelEndpointRepository.find.called).to.equal(false);
    });
  });

  describe('Slack and Teams turns in a known workspace', () => {
    const inboundLookup = {
      ...baseProvisionParams,
      platform: AgentPlatformEnum.SLACK,
      platformUserId: 'U1',
      inboundWorkspaceId: 'T-B',
    };
    const linkedInA = { subscriberId: 'sub-a', connectionIdentifier: 'conn-a', endpoint: { userId: 'U1' } };

    /** Connections by identifier; a workspace query finds the first one there with the same context. */
    function connectionsStub(
      connections: Array<{ identifier: string; workspace: { id?: string }; contextKeys?: string[] }>
    ) {
      return sinon
        .stub()
        .callsFake(
          async (query: { identifier?: string; 'workspace.id'?: string; contextKeys?: string[] }) =>
            connections.find(
              (connection) =>
                (!query.identifier || connection.identifier === query.identifier) &&
                (!query['workspace.id'] || connection.workspace.id === query['workspace.id']) &&
                (!query.contextKeys || String(connection.contextKeys) === String(query.contextKeys))
            ) ?? null
        );
    }

    const connA = { identifier: 'conn-a', workspace: { id: 'T-A' }, contextKeys: ['tenant:a'] };
    const connB = { identifier: 'conn-b', workspace: { id: 'T-B' }, contextKeys: ['tenant:b'] };

    it('does not use a link made in another workspace', async () => {
      const { resolver } = makeResolver({
        findByPlatformIdentity: sinon.stub().resolves(linkedInA),
        findConnection: connectionsStub([connA, connB]),
      });

      expect(await resolver.resolveSubscriber(inboundLookup)).to.deep.equal({ outcome: 'not_found' });
    });

    const keptLinks = [
      { name: 'made in this workspace', endpoint: linkedInA, connections: [{ ...connA, workspace: { id: 'T-B' } }] },
      { name: 'with no connection', endpoint: { subscriberId: 'sub-a' }, connections: [connA, connB] },
      { name: 'whose connection was deleted', endpoint: linkedInA, connections: [connB] },
      { name: 'whose connection names no workspace', endpoint: linkedInA, connections: [{ ...connA, workspace: {} }] },
      {
        name: "made in the same tenant's other workspace",
        endpoint: linkedInA,
        connections: [connA, { ...connB, contextKeys: ['tenant:a'] }],
      },
      {
        name: 'to a Teams user of this tenant, through the home tenant connection',
        endpoint: { ...linkedInA, endpoint: { userId: 'U1', tenantId: 't-b' } },
        connections: [connA, connB],
      },
    ];
    for (const { name, endpoint, connections } of keptLinks) {
      it(`keeps using a link ${name}`, async () => {
        const { resolver } = makeResolver({
          findByPlatformIdentity: sinon.stub().resolves(endpoint),
          findConnection: connectionsStub(connections),
        });

        expect(await resolver.resolveSubscriber(inboundLookup)).to.deep.equal({
          outcome: 'resolved',
          subscriberId: 'sub-a',
        });
      });
    }

    it('keeps using any link when the workspace is unknown', async () => {
      const { resolver, channelConnectionRepository } = makeResolver({
        findByPlatformIdentity: sinon.stub().resolves(linkedInA),
      });

      expect(await resolver.resolveSubscriber({ ...inboundLookup, inboundWorkspaceId: undefined })).to.deep.equal({
        outcome: 'resolved',
        subscriberId: 'sub-a',
      });
      expect(channelConnectionRepository.findOne.called).to.equal(false);
    });

    it('ties a provisioned user to the workspace connection, with an id of its own per workspace', async () => {
      const findConnection = connectionsStub([connA, connB]);
      const { resolver, createChannelEndpoint } = makeResolver({ findConnection });

      const inA = await resolver.resolveOrProvision({ ...inboundLookup, inboundWorkspaceId: 'T-A' });
      const inB = await resolver.resolveOrProvision(inboundLookup);

      expect(inA).to.not.deep.equal(inB);
      expect(createChannelEndpoint.execute.firstCall.args[0].connectionIdentifier).to.equal('conn-a');
      expect(createChannelEndpoint.execute.secondCall.args[0].connectionIdentifier).to.equal('conn-b');
    });

    it("ties a provisioned user to the workspace's newest connection", async () => {
      const findConnection = connectionsStub([connB]);
      const { resolver } = makeResolver({ findConnection });

      await resolver.resolveOrProvision(inboundLookup);

      const workspaceLookup = findConnection.getCalls().find((call) => call.args[0]['workspace.id'] === 'T-B');
      expect(workspaceLookup?.args[2]).to.deep.equal({ query: { sort: { updatedAt: -1, _id: -1 } } });
    });

    it('keeps the id it always had when the workspace has no connection', async () => {
      const { resolver, createChannelEndpoint } = makeResolver();

      const scoped = await resolver.resolveOrProvision(inboundLookup);
      const unscoped = await resolver.resolveOrProvision({ ...inboundLookup, inboundWorkspaceId: undefined });

      expect(scoped).to.deep.equal(unscoped);
      expect(createChannelEndpoint.execute.firstCall.args[0].connectionIdentifier).to.equal(undefined);
    });

    it('provisions a separate subscriber when another workspace holds the link, and finds it again', async () => {
      const findBySubscriberId = sinon.stub().resolves(null);
      const { resolver, createOrUpdateSubscriber, createChannelEndpoint } = makeResolver({
        findByPlatformIdentity: sinon.stub().resolves(linkedInA),
        findConnection: connectionsStub([connA, connB]),
        createChannelEndpointExecute: sinon.stub().rejects(DUPLICATE_KEY_ERROR),
        findBySubscriberId,
      });

      const first = await resolver.resolveOrProvision(inboundLookup);
      const { subscriberId, data } = createOrUpdateSubscriber.execute.firstCall.args[0];
      expect(first).to.deep.equal({ outcome: 'resolved', subscriberId });
      expect(subscriberId).to.not.equal('sub-a');

      findBySubscriberId.withArgs('env-1', subscriberId).resolves({ subscriberId, data });
      expect(await resolver.resolveSubscriber({ ...inboundLookup, isOpenAccess: true })).to.deep.equal(first);
      expect(await resolver.resolveOrProvision(inboundLookup)).to.deep.equal(first);
      expect(createOrUpdateSubscriber.execute.calledOnce).to.equal(true);
      expect(createChannelEndpoint.execute.calledOnce, 'no link is attempted while another holds it').to.equal(true);
    });

    it('finds the separate subscriber again when this workspace has no connection', async () => {
      const findBySubscriberId = sinon.stub().resolves(null);
      const { resolver, createOrUpdateSubscriber } = makeResolver({
        findByPlatformIdentity: sinon.stub().resolves(linkedInA),
        findConnection: connectionsStub([connA]),
        createChannelEndpointExecute: sinon.stub().rejects(DUPLICATE_KEY_ERROR),
        findBySubscriberId,
      });

      const inB = await resolver.resolveOrProvision(inboundLookup);
      const { subscriberId, data } = createOrUpdateSubscriber.execute.firstCall.args[0];
      const inC = await resolver.resolveOrProvision({ ...inboundLookup, inboundWorkspaceId: 'T-C' });
      expect(inB).to.deep.equal({ outcome: 'resolved', subscriberId });
      expect(inC).to.not.deep.equal(inB);

      findBySubscriberId.withArgs('env-1', subscriberId).resolves({ subscriberId, data });
      expect(await resolver.resolveSubscriber({ ...inboundLookup, isOpenAccess: true })).to.deep.equal(inB);
    });

    it('gives an id of its own when another workspace links the user while it is provisioned', async () => {
      const findByPlatformIdentity = sinon.stub().resolves(linkedInA);
      findByPlatformIdentity.onCall(0).resolves(null);
      findByPlatformIdentity.onCall(1).resolves(null);
      const { resolver, createOrUpdateSubscriber } = makeResolver({
        findByPlatformIdentity,
        findConnection: connectionsStub([connA]),
        createChannelEndpointExecute: sinon.stub().rejects(DUPLICATE_KEY_ERROR),
      });

      const result = await resolver.resolveOrProvision(inboundLookup);
      const [first, second] = createOrUpdateSubscriber.execute.getCalls().map((call) => call.args[0].subscriberId);

      expect(second).to.not.equal(first);
      expect(result).to.deep.equal({ outcome: 'resolved', subscriberId: second });
    });

    it('keeps the separate subscriber after the other workspace unlinks the user', async () => {
      const findByPlatformIdentity = sinon.stub().resolves(linkedInA);
      const createChannelEndpointExecute = sinon.stub().rejects(DUPLICATE_KEY_ERROR);
      const findBySubscriberId = sinon.stub().resolves(null);
      const { resolver, createOrUpdateSubscriber } = makeResolver({
        findByPlatformIdentity,
        findConnection: connectionsStub([connA]),
        createChannelEndpointExecute,
        findBySubscriberId,
      });
      const linked = await resolver.resolveOrProvision(inboundLookup);
      const { subscriberId, data } = createOrUpdateSubscriber.execute.firstCall.args[0];
      findBySubscriberId.withArgs('env-1', subscriberId).resolves({ subscriberId, data });

      findByPlatformIdentity.resolves(null);
      createChannelEndpointExecute.resolves(undefined);

      expect(await resolver.resolveSubscriber({ ...inboundLookup, isOpenAccess: true })).to.deep.equal(linked);
      expect(await resolver.resolveOrProvision(inboundLookup)).to.deep.equal(linked);
      expect(createChannelEndpointExecute.lastCall.args[0].subscriberId).to.equal(subscriberId);
      expect(createOrUpdateSubscriber.execute.calledOnce, 'its data is not written again').to.equal(true);
    });

    it('does not delete a subscriber it had before when linking it again fails', async () => {
      const subscriberDelete = sinon.stub().resolves(undefined);
      const { resolver } = makeResolver({
        findConnection: connectionsStub([connB]),
        findBySubscriberId: sinon.stub().callsFake(async (_environmentId: string, subscriberId: string) => ({
          subscriberId,
          data: { __novu_source: 'agent-platform-provision' },
        })),
        createChannelEndpointExecute: sinon.stub().rejects(new Error('database unavailable')),
        subscriberDelete,
      });

      const error = await resolver.resolveOrProvision(inboundLookup).catch((err: Error) => err);

      expect((error as Error).message).to.equal('database unavailable');
      expect(subscriberDelete.called).to.equal(false);
    });

    for (const { name, endpoint } of [
      { name: 'an unlinked user back in', endpoint: null },
      { name: 'a user linked only in another workspace in', endpoint: linkedInA },
    ]) {
      it(`does not let ${name} to an agent that is not open to anyone`, async () => {
        const { resolver } = makeResolver({
          findByPlatformIdentity: sinon.stub().resolves(endpoint),
          findConnection: connectionsStub([connA, connB]),
          findBySubscriberId: sinon.stub().callsFake(async (_environmentId: string, subscriberId: string) => ({
            subscriberId,
            data: { __novu_source: 'agent-platform-provision' },
          })),
        });

        expect(await resolver.resolveSubscriber(inboundLookup)).to.deep.equal({ outcome: 'not_found' });
      });
    }
  });
});

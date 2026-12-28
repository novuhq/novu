import { InMemoryLRUCacheService, SensitiveFieldsReader } from '@novu/application-generic';
import { ConversationParticipantTypeEnum, ConversationRepository, ConversationStatusEnum } from '@novu/dal';
import {
  AGENT_REPLY_METADATA_KEYS,
  ApiServiceLevelEnum,
  EnvironmentTypeEnum,
  FeatureFlagsKeysEnum,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import {
  AgentConversationService,
  DEFAULT_CONVERSATION_TITLE,
  getConversationTitle,
  getInboundActivityPreview,
  INBOUND_ATTACHMENT_ONLY_PREVIEW,
  normalizeAgentConversationTitle,
} from './agent-conversation.service';
import { ConversationActivityLedger } from './conversation-activity-ledger';

/** Only the repository surface a given test exercises; widened once at the constructor boundary. */
type ConversationRepositoryDouble = Partial<ConversationRepository>;

/** The ledger methods the service delegates to, kept as stubs so sinon assertions stay typed. */
type ConversationActivityLedgerDouble = Record<
  | 'persistAgentMessage'
  | 'persistWorkflowOriginHydration'
  | 'isWorkflowOriginHydrated'
  | 'persistMcpConnectionRequest'
  | 'persistMcpConnectionResult'
  | 'persistToolResult'
  | 'persistInboundMessage'
  | 'persistResolveSignal'
  | 'persistTriggerSignal'
  | 'persistRunLifecycle'
  | 'listForView'
  | 'mint',
  sinon.SinonStub
>;

describe('AgentConversationService', () => {
  function makeLogger() {
    return {
      setContext: sinon.stub(),
      debug: sinon.stub(),
      warn: sinon.stub(),
      error: sinon.stub(),
      info: sinon.stub(),
    };
  }

  function baseCreateParams() {
    return {
      environmentId: 'env-1',
      organizationId: 'org-1',
      agentId: 'agent-a',
      platform: 'telegram',
      integrationId: 'integration-a',
      platformThreadId: '999888777',
      participantId: 'telegram:111',
      participantType: ConversationParticipantTypeEnum.PLATFORM_USER,
      platformUserId: '111',
      firstMessageText: 'hello',
    };
  }

  function makeLedger(overrides: Partial<ConversationActivityLedgerDouble> = {}): ConversationActivityLedgerDouble {
    return {
      persistAgentMessage: sinon.stub().resolves({ activity: {}, created: true }),
      persistWorkflowOriginHydration: sinon.stub().resolves(undefined),
      isWorkflowOriginHydrated: sinon.stub().resolves(false),
      persistMcpConnectionRequest: sinon.stub().resolves({}),
      persistMcpConnectionResult: sinon.stub().resolves({}),
      persistToolResult: sinon.stub().resolves(undefined),
      persistInboundMessage: sinon.stub().resolves({}),
      persistResolveSignal: sinon.stub().resolves(undefined),
      persistTriggerSignal: sinon.stub().resolves(undefined),
      persistRunLifecycle: sinon.stub().resolves(null),
      listForView: sinon.stub().resolves({ data: [], hasMore: false }),
      mint: sinon.stub().resolves(1),
      ...overrides,
    };
  }

  /**
   * What `SensitiveFieldsReader` reads, with an Enterprise organization in a Production environment: the data privacy
   * flag off by default, so nothing is read. Every flag but the LRU cache's follows `dataPrivacyFlag`.
   */
  function makeDataPrivacy({ dataPrivacyFlag = false }: { dataPrivacyFlag?: boolean } = {}) {
    const reads: string[] = [];
    const featureFlagsService = {
      getFlag: async ({ key }: { key: FeatureFlagsKeysEnum }) =>
        (key !== FeatureFlagsKeysEnum.IS_LRU_CACHE_ENABLED && dataPrivacyFlag) as never,
    };

    return {
      reads,
      logger: makeLogger(),
      featureFlagsService,
      organizationRepository: {
        findById: sinon.stub().callsFake(async (organizationId: string) => {
          reads.push(`organization ${organizationId}`);

          return {
            _id: organizationId,
            apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE,
            dataPrivacySettings: { filter: { enabled: true }, sensitiveFields: ['otp', 'loginLink'] },
          };
        }),
      },
      environmentRepository: {
        findByIdAndOrganization: async (environmentId: string) => {
          reads.push(`environment ${environmentId}`);

          return { _id: environmentId, type: EnvironmentTypeEnum.PROD };
        },
      },
      inMemoryLRUCacheService: new InMemoryLRUCacheService(featureFlagsService as never),
      sensitiveFieldFilter: {
        filterRuns: sinon.stub().resolves(),
        filterConversation: sinon.stub().resolves(),
      },
    };
  }

  function makeService(
    conversationRepository: ConversationRepositoryDouble,
    ledger: Partial<ConversationActivityLedger> = makeLedger(),
    dataPrivacy: ReturnType<typeof makeDataPrivacy> = makeDataPrivacy()
  ) {
    return new AgentConversationService(
      conversationRepository as ConversationRepository,
      ledger as ConversationActivityLedger,
      dataPrivacy.logger as never,
      new SensitiveFieldsReader(
        dataPrivacy.featureFlagsService as never,
        dataPrivacy.organizationRepository as never,
        dataPrivacy.environmentRepository as never,
        dataPrivacy.inMemoryLRUCacheService
      ),
      dataPrivacy.sensitiveFieldFilter
    );
  }

  describe('getConversationTitle', () => {
    it('returns trimmed text truncated to 200 characters', () => {
      const longText = 'a'.repeat(250);

      expect(getConversationTitle(`  ${longText}  `)).to.equal('a'.repeat(200));
    });

    it('returns default title when preview text is empty', () => {
      expect(getConversationTitle('')).to.equal(DEFAULT_CONVERSATION_TITLE);
      expect(getConversationTitle('   ')).to.equal(DEFAULT_CONVERSATION_TITLE);
    });
  });

  describe('normalizeAgentConversationTitle', () => {
    it('keeps the title on one line and cuts it to 200 characters', () => {
      expect(normalizeAgentConversationTitle('  Welcome\n\temail   flow ')).to.equal('Welcome email flow');
      expect(normalizeAgentConversationTitle(`${'a'.repeat(199)} b c`)).to.equal('a'.repeat(199));
    });

    it('returns undefined for a title without text', () => {
      expect(normalizeAgentConversationTitle('  \n ')).to.equal(undefined);
      expect(normalizeAgentConversationTitle(42)).to.equal(undefined);
      expect(normalizeAgentConversationTitle(undefined)).to.equal(undefined);
    });
  });

  describe('getInboundActivityPreview', () => {
    it('returns attachment preview when message has no text but has attachments', () => {
      expect(getInboundActivityPreview('', { hasPlatformAttachments: true })).to.equal(INBOUND_ATTACHMENT_ONLY_PREVIEW);
    });

    it('returns empty string when there is no text and no attachments', () => {
      expect(getInboundActivityPreview('')).to.equal('');
      expect(getInboundActivityPreview('   ')).to.equal('');
    });
  });

  it('uses a non-empty title when creating a conversation from empty inbound text', async () => {
    const findByPlatformThread = sinon.stub().resolves(null);
    const create = sinon.stub().resolves({
      _id: 'new-conv',
      participants: [],
      channels: [],
      status: ConversationStatusEnum.ACTIVE,
    });

    const conversationRepository = {
      findByPlatformThread,
      create,
      updateStatus: sinon.stub(),
      updateParticipants: sinon.stub(),
    };

    const service = makeService(conversationRepository);

    await service.createOrGetConversation({
      ...baseCreateParams(),
      firstMessageText: '',
    });

    expect(create.calledOnce).to.equal(true);
    expect(create.firstCall.args[0].title).to.equal(DEFAULT_CONVERSATION_TITLE);
  });

  it('joins the conversation another message of the thread created in the meantime', async () => {
    const winner = {
      _id: 'winner',
      status: ConversationStatusEnum.ACTIVE,
      participants: [{ type: ConversationParticipantTypeEnum.SUBSCRIBER, id: 'sub-1' }],
      channels: [],
    };
    const create = sinon.stub().rejects(Object.assign(new Error('E11000 duplicate key error'), { code: 11000 }));
    const findByPlatformThread = sinon.stub().resolves(null);
    findByPlatformThread.onSecondCall().resolves(winner);
    const service = makeService({
      findByPlatformThread,
      create,
      updateStatus: sinon.stub(),
      updateParticipants: sinon.stub(),
    });

    const conversation = await service.createOrGetConversation(baseCreateParams());

    expect(conversation._id).to.equal('winner');
    expect(create.calledOnce).to.equal(true);
  });

  it('stamps sorted contextKeys on create when provided', async () => {
    const create = sinon.stub().resolves({
      _id: 'new-conv',
      participants: [],
      channels: [],
      status: ConversationStatusEnum.ACTIVE,
    });

    const conversationRepository = {
      findByPlatformThread: sinon.stub().resolves(null),
      create,
      updateStatus: sinon.stub(),
      updateParticipants: sinon.stub(),
    };

    const service = makeService(conversationRepository);

    await service.createOrGetConversation({
      ...baseCreateParams(),
      platform: 'web_chat',
      contextKeys: ['tenant:acme', 'app:billing'],
    });

    expect(create.calledOnce).to.equal(true);
    expect(create.firstCall.args[0].contextKeys).to.deep.equal(['app:billing', 'tenant:acme']);
  });

  it('rejects reuse when stored conversation has contextKeys but caller omits them', async () => {
    const existing = {
      _id: 'existing-conv',
      status: ConversationStatusEnum.ACTIVE,
      participants: [{ type: ConversationParticipantTypeEnum.SUBSCRIBER, id: 'sub-1' }],
      channels: [],
      contextKeys: ['tenant:acme'],
    };

    const conversationRepository = {
      findByPlatformThread: sinon.stub().resolves(existing),
      updateStatus: sinon.stub(),
      updateParticipants: sinon.stub(),
    };

    const service = makeService(conversationRepository);

    let threw = false;
    try {
      await service.createOrGetConversation({
        ...baseCreateParams(),
        platform: 'web_chat',
      });
    } catch (err) {
      threw = true;
      expect((err as Error).message).to.equal('Conversation context mismatch');
    }
    expect(threw).to.equal(true);
  });

  it('rejects reuse when session contextKeys do not match stored conversation', async () => {
    const existing = {
      _id: 'existing-conv',
      status: ConversationStatusEnum.ACTIVE,
      participants: [{ type: ConversationParticipantTypeEnum.SUBSCRIBER, id: 'sub-1' }],
      channels: [],
      contextKeys: ['tenant:acme'],
    };

    const findOne = sinon.stub().resolves(null);
    const conversationRepository = {
      findByPlatformThread: sinon.stub().resolves(existing),
      findOne,
      buildContextExactMatchQuery: sinon.stub().returns({ contextKeys: { $all: ['tenant:globex'], $size: 1 } }),
      updateStatus: sinon.stub(),
      updateParticipants: sinon.stub(),
    };

    const service = makeService(conversationRepository);

    let threw = false;
    try {
      await service.createOrGetConversation({
        ...baseCreateParams(),
        platform: 'web_chat',
        contextKeys: ['tenant:globex'],
      });
    } catch (err) {
      threw = true;
      expect((err as Error).message).to.equal('Conversation context mismatch');
    }
    expect(threw).to.equal(true);
    expect(findOne.calledOnce).to.equal(true);
  });

  it('omits contextKeys on create when not provided', async () => {
    const create = sinon.stub().resolves({
      _id: 'new-conv',
      participants: [],
      channels: [],
      status: ConversationStatusEnum.ACTIVE,
    });

    const conversationRepository = {
      findByPlatformThread: sinon.stub().resolves(null),
      create,
      updateStatus: sinon.stub(),
      updateParticipants: sinon.stub(),
    };

    const service = makeService(conversationRepository);

    await service.createOrGetConversation(baseCreateParams());

    expect(create.calledOnce).to.equal(true);
    expect(create.firstCall.args[0]).to.not.have.property('contextKeys');
  });

  it('scopes createOrGetConversation lookup by agent id and integration id', async () => {
    const findByPlatformThread = sinon.stub().resolves(null);
    const create = sinon.stub().resolves({
      _id: 'new-conv',
      participants: [],
      channels: [],
      status: ConversationStatusEnum.ACTIVE,
    });

    const conversationRepository = {
      findByPlatformThread,
      create,
      updateStatus: sinon.stub(),
      updateParticipants: sinon.stub(),
    };

    const service = makeService(conversationRepository);

    await service.createOrGetConversation(baseCreateParams());

    expect(findByPlatformThread.calledOnce).to.equal(true);
    expect(findByPlatformThread.firstCall.args).to.deep.equal([
      'env-1',
      'org-1',
      'agent-a',
      'integration-a',
      '999888777',
    ]);
  });

  it('orchestrates resolveConversation across repository and ledger', async () => {
    const updateStatus = sinon.stub().resolves(undefined);
    const markBillingResolved = sinon.stub().resolves(undefined);
    const clearExternalSessionId = sinon.stub().resolves(undefined);
    const persistResolveSignal = sinon.stub().resolves(undefined);
    const conversationRepository = {
      updateStatus,
      markBillingResolved,
      clearExternalSessionId,
    };
    const ledger = makeLedger({ persistResolveSignal });
    const service = makeService(conversationRepository, ledger);
    const params = {
      conversationId: 'conv-1',
      channel: { platform: 'slack', _integrationId: 'int-1', platformThreadId: 'thread-1' },
      agentIdentifier: 'agent-a',
      environmentId: 'env-1',
      organizationId: 'org-1',
      summary: 'done',
    };

    await service.resolveConversation(params);

    expect(updateStatus.calledOnce).to.equal(true);
    expect(markBillingResolved.calledOnce).to.equal(true);
    expect(clearExternalSessionId.calledOnce).to.equal(true);
    expect(persistResolveSignal.calledOnce).to.equal(true);
    expect(persistResolveSignal.firstCall.args[0]).to.include({
      content: 'done',
      summary: 'done',
    });
  });

  it("keeps the agent's thread subscription when customer code clears the metadata", async () => {
    const updateMetadata = sinon.stub().resolves();
    const service = makeService({ updateMetadata }, {
      persistMetadataSignal: sinon.stub().resolves(),
    } as Partial<ConversationActivityLedger>);

    await service.updateMetadata({
      conversationId: 'conv-1',
      environmentId: 'env-1',
      organizationId: 'org-1',
      agentIdentifier: 'agent-a',
      channel: { platform: 'slack', _integrationId: 'integration-a', platformThreadId: 'slack:C1:1.1' },
      currentMetadata: { score: 1, [AGENT_REPLY_METADATA_KEYS.threadSubscribed]: true },
      ops: [{ action: 'clear' }],
    });

    sinon.assert.calledOnceWithExactly(updateMetadata, 'env-1', 'org-1', 'conv-1', {
      [AGENT_REPLY_METADATA_KEYS.threadSubscribed]: true,
    });
  });

  describe('resolveConversation with Filter', () => {
    const originalEnv = { ...process.env };
    const params = {
      conversationId: 'conv-1',
      channel: { platform: 'slack', _integrationId: 'int-1', platformThreadId: 'thread-1' },
      agentIdentifier: 'agent-a',
      environmentId: 'env-1',
      organizationId: 'org-1',
    };
    const conversationRepository = () => ({
      updateStatus: sinon.stub().resolves(undefined),
      markBillingResolved: sinon.stub().resolves(undefined),
      clearExternalSessionId: sinon.stub().resolves(undefined),
    });

    beforeEach(() => {
      process.env.NOVU_ENTERPRISE = 'true';
      delete process.env.IS_SELF_HOSTED;
    });

    afterEach(() => {
      process.env = { ...originalEnv };
    });

    it("filters the resolved conversation's activities with the organization's words once the resolve is written", async () => {
      let writeResolveSignal: () => void = () => {};
      const ledger = makeLedger({
        persistResolveSignal: sinon.stub().returns(
          new Promise<void>((resolve) => {
            writeResolveSignal = resolve;
          })
        ),
      });
      const dataPrivacy = makeDataPrivacy({ dataPrivacyFlag: true });

      const resolving = makeService(conversationRepository(), ledger, dataPrivacy).resolveConversation(params);
      await new Promise(setImmediate);
      sinon.assert.notCalled(dataPrivacy.sensitiveFieldFilter.filterConversation);

      writeResolveSignal();
      await resolving;

      sinon.assert.calledOnceWithExactly(dataPrivacy.sensitiveFieldFilter.filterConversation, {
        conversationId: 'conv-1',
        environmentId: 'env-1',
        organizationId: 'org-1',
        sensitiveFields: ['otp', 'loginLink'],
      });
    });

    it('filters nothing when the caller skips the filter', async () => {
      const dataPrivacy = makeDataPrivacy({ dataPrivacyFlag: true });

      await makeService(conversationRepository(), makeLedger(), dataPrivacy).resolveConversation(params, {
        skipSensitiveFieldFilter: true,
      });
      await new Promise(setImmediate);

      sinon.assert.notCalled(dataPrivacy.sensitiveFieldFilter.filterConversation);
    });

    it('filters nothing and reads nothing without the data privacy flag', async () => {
      const dataPrivacy = makeDataPrivacy();

      await makeService(conversationRepository(), makeLedger(), dataPrivacy).resolveConversation(params);

      sinon.assert.notCalled(dataPrivacy.sensitiveFieldFilter.filterConversation);
      expect(dataPrivacy.reads).to.deep.equal([]);
    });

    it('still resolves when filtering fails, and logs it', async () => {
      const dataPrivacy = makeDataPrivacy({ dataPrivacyFlag: true });
      dataPrivacy.sensitiveFieldFilter.filterConversation.rejects(new Error('Mongo is down'));

      await makeService(conversationRepository(), makeLedger(), dataPrivacy).resolveConversation(params);

      sinon.assert.calledOnce(dataPrivacy.logger.error);
    });

    it('still resolves when reading the words fails, and logs it', async () => {
      const dataPrivacy = makeDataPrivacy({ dataPrivacyFlag: true });
      dataPrivacy.organizationRepository.findById.rejects(new Error('Mongo is down'));

      await makeService(conversationRepository(), makeLedger(), dataPrivacy).resolveConversation(params);

      sinon.assert.notCalled(dataPrivacy.sensitiveFieldFilter.filterConversation);
      sinon.assert.calledOnce(dataPrivacy.logger.error);
    });
  });
});

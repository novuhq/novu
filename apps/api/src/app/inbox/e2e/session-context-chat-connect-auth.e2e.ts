import { randomUUID } from 'node:crypto';
import { CacheService, createContextHash, encryptCredentials } from '@novu/application-generic';
import { ContextRepository, EnvironmentRepository, IntegrationRepository } from '@novu/dal';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  ContextPayload,
  createContextKey,
  EnvironmentTypeEnum,
  InAppProviderIdEnum,
} from '@novu/shared';
import { testServer, UserSession } from '@novu/testing';
import { expect } from 'chai';
import { startTelegramApiStub, type TelegramApiStub } from '../../agents/e2e/helpers/telegram-api-stub';
import { resolveCallerContextKeys } from '../../channel-connections/usecases/channel-connection.utils';
import { CreateNovuIntegrationsCommand } from '../../integrations/usecases/create-novu-integrations/create-novu-integrations.command';
import { CreateNovuIntegrations } from '../../integrations/usecases/create-novu-integrations/create-novu-integrations.usecase';
import { verifyChatOAuthState } from '../../integrations/usecases/generate-chat-oath-url/chat-oauth-state';
import { NovuTokens } from '../../shared/services/novu-tokens.service';
import { integrationTelegramLinkScope } from '../../telegram-linking/telegram-link-scope';
import { TelegramStartCodeService } from '../../telegram-linking/telegram-start-code.service';

const environmentRepository = new EnvironmentRepository();
const integrationRepository = new IntegrationRepository();
const contextRepository = new ContextRepository();

const VICTIM_CONTEXT: ContextPayload = { tenant: 'victim-tenant' };
const VICTIM_KEY = createContextKey('tenant', 'victim-tenant');
const OTHER_CONTEXT: ContextPayload = { tenant: 'other-tenant' };
const ATTACKER_SUBSCRIBER_ID = 'inbox-attacker';

/**
 * An unsigned inbox session (in-app HMAC off, the development default) must not be able to
 * mint Slack, Teams, Webex, or Telegram connect state bound to a context the chat integration
 * requires a context hash for. A hash authorizes only the context it signs.
 */
describe('Inbox chat connect context authentication #novu-v2', () => {
  let session: UserSession;
  let applicationIdentifier: string;
  let environmentId: string;
  let organizationId: string;
  let signingKey: string;
  let telegramStub: TelegramApiStub;
  const chatIntegrations = new Map<ChatProviderIdEnum, { identifier: string; integrationId: string }>();

  before(async () => {
    session = new UserSession();
    await session.initialize();
    telegramStub = await startTelegramApiStub();

    signingKey = randomUUID();
    const environment = await environmentRepository.create({
      identifier: `app-${randomUUID()}`,
      name: 'Development',
      type: EnvironmentTypeEnum.DEV,
      _organizationId: session.organization._id,
      apiKeys: [
        {
          key: signingKey,
          _userId: session.user._id,
        },
      ],
    });
    environmentId = environment._id;
    organizationId = session.organization._id;
    applicationIdentifier = environment.identifier;

    await testServer.getService(CreateNovuIntegrations).execute(
      CreateNovuIntegrationsCommand.create({
        environmentId,
        organizationId,
        userId: session.user._id,
        name: 'Development',
        environmentType: EnvironmentTypeEnum.DEV,
      })
    );

    const inApp = await integrationRepository.findOne({
      _environmentId: environmentId,
      _organizationId: organizationId,
      providerId: InAppProviderIdEnum.Novu,
      channel: ChannelTypeEnum.IN_APP,
    });
    expect(inApp, 'development environment has an in-app integration').to.exist;
    expect(inApp?.credentials?.hmac, 'development in-app HMAC stays off').to.not.equal(true);

    chatIntegrations.set(
      ChatProviderIdEnum.Slack,
      await createChatIntegration(ChatProviderIdEnum.Slack, { clientId: 'test-client-id', hmac: true })
    );
    chatIntegrations.set(
      ChatProviderIdEnum.MsTeams,
      await createChatIntegration(ChatProviderIdEnum.MsTeams, { clientId: 'test-client-id', hmac: true })
    );
    chatIntegrations.set(
      ChatProviderIdEnum.WebexMessaging,
      await createChatIntegration(ChatProviderIdEnum.WebexMessaging, { clientId: 'test-client-id', hmac: true })
    );
    chatIntegrations.set(
      ChatProviderIdEnum.Telegram,
      await createChatIntegration(
        ChatProviderIdEnum.Telegram,
        encryptCredentials({
          apiToken: 'placeholder-bot-token',
          token: 'placeholder-webhook-secret',
          hmac: true,
        })
      )
    );
  });

  after(async () => {
    await telegramStub?.close();
  });

  it('stores an attacker-chosen context on an unsigned development inbox session', async () => {
    const opened = await openUnsignedSession(VICTIM_CONTEXT);

    expect(opened.status, JSON.stringify(opened.body)).to.equal(201);
    expect(opened.body.data.contextKeys).to.include(VICTIM_KEY);

    const stored = await contextRepository.findOne({
      _environmentId: environmentId,
      _organizationId: organizationId,
      type: 'tenant',
      id: 'victim-tenant',
    });
    expect(stored?.key).to.equal(VICTIM_KEY);
  });

  for (const providerId of [ChatProviderIdEnum.Slack, ChatProviderIdEnum.MsTeams, ChatProviderIdEnum.WebexMessaging]) {
    it(`does not bind the unsigned session context on a shared ${providerId} connect`, async () => {
      const opened = await openUnsignedSession(VICTIM_CONTEXT);
      expect(opened.status, JSON.stringify(opened.body)).to.equal(201);

      const response = await inboxPost('/v1/inbox/channel-connections/oauth', opened.token, {
        integrationIdentifier: integrationIdentifier(providerId),
        connectionMode: 'shared',
      });

      await expectResponseDoesNotAuthorizeVictim(response);
    });

    it(`does not bind the unsigned session context on a ${providerId} link-user`, async () => {
      const opened = await openUnsignedSession(VICTIM_CONTEXT);
      expect(opened.status, JSON.stringify(opened.body)).to.equal(201);

      const response = await inboxPost('/v1/inbox/channel-endpoints/oauth', opened.token, {
        integrationIdentifier: integrationIdentifier(providerId),
        subscriberId: ATTACKER_SUBSCRIBER_ID,
        connectionIdentifier: `${providerId}-connection`,
      });

      await expectResponseDoesNotAuthorizeVictim(response);
    });
  }

  it('does not bind the unsigned session context on a Telegram subscriber link', async () => {
    const opened = await openUnsignedSession(VICTIM_CONTEXT);
    expect(opened.status, JSON.stringify(opened.body)).to.equal(201);
    telegramStub.reset();

    const response = await inboxPost('/v1/inbox/channel-endpoints/link', opened.token, {
      integrationIdentifier: integrationIdentifier(ChatProviderIdEnum.Telegram),
    });

    await expectResponseDoesNotAuthorizeVictim(
      response,
      chatIntegrations.get(ChatProviderIdEnum.Telegram)?.integrationId
    );
    await expectNoStoredTelegramCodeForVictim();
  });

  it('does not let a hash for a different context authorize the unsigned session context', async () => {
    const opened = await openUnsignedSession(VICTIM_CONTEXT);
    expect(opened.status, JSON.stringify(opened.body)).to.equal(201);
    const contextHash = createContextHash(signingKey, OTHER_CONTEXT);
    expect(contextHash).to.be.a('string');

    const response = await inboxPost('/v1/inbox/channel-connections/oauth', opened.token, {
      integrationIdentifier: integrationIdentifier(ChatProviderIdEnum.Slack),
      connectionMode: 'shared',
      context: OTHER_CONTEXT,
      contextHash,
    });

    await expectResponseDoesNotAuthorizeVictim(response);
  });

  it('binds the context a valid context hash signs, including when the unsigned session already carries that context', async () => {
    const opened = await openUnsignedSession(VICTIM_CONTEXT);
    expect(opened.status, JSON.stringify(opened.body)).to.equal(201);
    const contextHash = createContextHash(signingKey, VICTIM_CONTEXT);
    expect(contextHash).to.be.a('string');

    const response = await inboxPost('/v1/inbox/channel-connections/oauth', opened.token, {
      integrationIdentifier: integrationIdentifier(ChatProviderIdEnum.Slack),
      connectionMode: 'shared',
      context: VICTIM_CONTEXT,
      contextHash,
    });

    expect(response.status, JSON.stringify(response.body)).to.equal(201);
    const bound = await authorizedContextKeys(response.body.data.url as string);
    expect(bound).to.include(VICTIM_KEY);
  });

  async function createChatIntegration(
    providerId: ChatProviderIdEnum,
    credentials: Record<string, unknown>
  ): Promise<{ identifier: string; integrationId: string }> {
    const identifier = `${providerId}-context-auth-${randomUUID()}`;
    const integration = await integrationRepository.create({
      _environmentId: environmentId,
      _organizationId: organizationId,
      providerId,
      channel: ChannelTypeEnum.CHAT,
      credentials,
      active: true,
      identifier,
    });

    return { identifier, integrationId: String(integration._id) };
  }

  function integrationIdentifier(providerId: ChatProviderIdEnum): string {
    const identifier = chatIntegrations.get(providerId)?.identifier;
    expect(identifier, `${providerId} integration`).to.be.a('string');

    return identifier as string;
  }

  async function openUnsignedSession(context: ContextPayload): Promise<{ status: number; body: any; token: string }> {
    const response = await session.testAgent.post('/v1/inbox/session').send({
      applicationIdentifier,
      subscriberId: ATTACKER_SUBSCRIBER_ID,
      context,
    });

    return {
      status: response.status,
      body: response.body,
      token: response.body?.data?.token,
    };
  }

  function inboxPost(path: string, token: string, body: Record<string, unknown>) {
    return session.testAgent.post(path).set('Authorization', `Bearer ${token}`).send(body);
  }

  async function expectResponseDoesNotAuthorizeVictim(
    response: { status: number; body: { data?: { url?: string }; message?: unknown } },
    telegramIntegrationId?: string
  ) {
    if (response.status < 200 || response.status >= 300) {
      expect(response.status, JSON.stringify(response.body)).to.be.within(400, 499);

      return;
    }

    expect(response.body.data?.url, JSON.stringify(response.body)).to.be.a('string');
    const bound = await authorizedContextKeys(response.body.data?.url as string, telegramIntegrationId);
    expect(bound, 'unsigned session context was authorized for chat connect').to.not.include(VICTIM_KEY);
  }

  async function authorizedContextKeys(url: string, telegramIntegrationId?: string): Promise<string[]> {
    const parsed = new URL(url);
    const state = parsed.searchParams.get('state');
    if (state) {
      const verified = verifyChatOAuthState(testServer.getService(NovuTokens), state);

      return resolveCallerContextKeys(verified);
    }

    const code = parsed.searchParams.get('start');
    expect(code, 'connect response did not include OAuth state or a Telegram start code').to.be.a('string');
    const consumed = await testServer.getService(TelegramStartCodeService).consumeIfMatches(code as string, {
      environmentId,
      organizationId,
      integrationId: telegramIntegrationId ?? integrationIdentifier(ChatProviderIdEnum.Telegram),
      linkScope: integrationTelegramLinkScope(),
    });
    expect(consumed.status).to.equal('consumed');
    if (consumed.status !== 'consumed') {
      return [];
    }

    return resolveCallerContextKeys({
      context: consumed.payload.context,
      contextKeys: consumed.payload.contextKeys,
    });
  }

  async function expectNoStoredTelegramCodeForVictim() {
    const cache = testServer.getService(CacheService);
    const keys = (await cache.keys('telegram-start-code:*')) ?? [];
    const values = keys.length > 0 ? await cache.mget(keys) : [];
    const leaked = values.filter(
      (value) => typeof value === 'string' && value.includes(environmentId) && value.includes(VICTIM_KEY)
    );
    expect(leaked, 'a Telegram start code for the unsigned context was stored').to.deep.equal([]);
  }
});

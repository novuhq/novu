import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  CreateOrUpdateSubscriberUseCase,
  createHash,
  FeatureFlagsService,
  PinoLogger,
} from '@novu/application-generic';
import { CommunityOrganizationRepository, EnvironmentRepository, IntegrationRepository } from '@novu/dal';
import { ChatProviderIdEnum } from '@novu/shared';
import axios from 'axios';
import { expect } from 'chai';
import sinon from 'sinon';
import { ApiKeyRevocationService } from '../../../auth/api-key-revocation/api-key-revocation.service';
import { CreateChannelEndpoint } from '../../../channel-endpoints/usecases/create-channel-endpoint/create-channel-endpoint.usecase';
import { NovuTokens } from '../../../shared/services/novu-tokens.service';
import { type LegacyChatOauthState, signLegacyChatOauthState } from '../chat-oauth/legacy-chat-oauth-state';
import { ChatOauthCallbackCommand } from './chat-oauth-callback.command';
import { ChatOauthCallback } from './chat-oauth-callback.usecase';

const ENVIRONMENT_ID = '6a6600c7762b9e152a1f6728';
const ORGANIZATION_ID = '6a6600c715029ec38931ec00';
const SUBSCRIBER_ID = 'victim-subscriber';
const API_KEY = 'victim-environment-api-key';
const ATTACKER_WEBHOOK = 'https://hooks.slack.com/services/ATTACKER/WORKSPACE/PWNED';

function buildCommand(overrides: Partial<ChatOauthCallbackCommand> = {}): ChatOauthCallbackCommand {
  return ChatOauthCallbackCommand.create({
    environmentId: ENVIRONMENT_ID,
    subscriberId: SUBSCRIBER_ID,
    providerId: ChatProviderIdEnum.Slack,
    providerCode: 'oauth-code',
    ...overrides,
  });
}

const novuTokens = new NovuTokens();

function buildState(overrides: Partial<LegacyChatOauthState> = {}): string {
  return signLegacyChatOauthState(novuTokens, {
    environmentId: ENVIRONMENT_ID,
    subscriberId: SUBSCRIBER_ID,
    providerId: ChatProviderIdEnum.Slack,
    subscriberVerified: false,
    ...overrides,
  });
}

/** The state this flow minted before NovuTokens: an HMAC of the payload with the environment API key. */
function buildApiKeyHmacState(): string {
  const payload = JSON.stringify({
    environmentId: ENVIRONMENT_ID,
    subscriberId: SUBSCRIBER_ID,
    providerId: ChatProviderIdEnum.Slack,
    subscriberVerified: true,
    timestamp: Date.now(),
  });

  return Buffer.from(`${payload}.${createHash(API_KEY, payload)}`).toString('base64url');
}

describe('ChatOauthCallback (deprecated per-subscriber chat OAuth)', () => {
  let usecase: ChatOauthCallback;
  let integrationRepository: sinon.SinonStubbedInstance<IntegrationRepository>;
  let environmentRepository: sinon.SinonStubbedInstance<EnvironmentRepository>;
  let organizationRepository: sinon.SinonStubbedInstance<CommunityOrganizationRepository>;
  let featureFlagsService: { getFlag: sinon.SinonStub };
  let createSubscriber: sinon.SinonStubbedInstance<CreateOrUpdateSubscriberUseCase>;
  let createChannelEndpoint: sinon.SinonStubbedInstance<CreateChannelEndpoint>;
  let apiKeyRevocationService: sinon.SinonStubbedInstance<ApiKeyRevocationService>;

  function stubIntegration(credentials: Record<string, unknown>) {
    integrationRepository.findOne.resolves({
      _id: 'integration-id',
      _environmentId: ENVIRONMENT_ID,
      _organizationId: ORGANIZATION_ID,
      identifier: 'victim-slack',
      providerId: ChatProviderIdEnum.Slack,
      credentials,
    } as any);
  }

  function stubHmacRequiredEnabled(enabled: boolean) {
    featureFlagsService.getFlag.resolves(enabled);
  }

  beforeEach(() => {
    process.env.API_ROOT_URL = 'https://api.novu.co';

    integrationRepository = sinon.createStubInstance(IntegrationRepository);
    environmentRepository = sinon.createStubInstance(EnvironmentRepository);
    organizationRepository = sinon.createStubInstance(CommunityOrganizationRepository);
    featureFlagsService = { getFlag: sinon.stub() };
    createSubscriber = sinon.createStubInstance(CreateOrUpdateSubscriberUseCase);
    createChannelEndpoint = sinon.createStubInstance(CreateChannelEndpoint);
    apiKeyRevocationService = sinon.createStubInstance(ApiKeyRevocationService);
    apiKeyRevocationService.getSigningKeys.callsFake(async ({ apiKeys }) => apiKeys.map((apiKey) => apiKey.key));

    environmentRepository.findOne.resolves({
      _id: ENVIRONMENT_ID,
      _organizationId: ORGANIZATION_ID,
      apiKeys: [{ key: API_KEY }],
    } as any);
    environmentRepository.getApiKeys.resolves([{ key: API_KEY } as any]);
    organizationRepository.findOne.resolves({
      _id: ORGANIZATION_ID,
      createdAt: new Date('2020-01-01'),
    } as any);
    stubHmacRequiredEnabled(true);

    stubIntegration({ clientId: 'victim-client-id', secretKey: 'victim-secret', hmac: true });

    sinon.stub(axios, 'post').resolves({ data: { ok: true, incoming_webhook: { url: ATTACKER_WEBHOOK } } } as any);

    usecase = new ChatOauthCallback(
      integrationRepository as any,
      environmentRepository as any,
      organizationRepository as any,
      featureFlagsService as unknown as FeatureFlagsService,
      createSubscriber as any,
      createChannelEndpoint as any,
      sinon.createStubInstance(PinoLogger) as any,
      apiKeyRevocationService as any,
      { isRequired: async () => false } as any,
      novuTokens
    );
  });

  afterEach(() => {
    sinon.restore();
  });

  it('blocks new organizations when the Slack integration does not enable HMAC', async () => {
    stubIntegration({ clientId: 'victim-client-id', secretKey: 'victim-secret' });

    await expectRejection(usecase.execute(buildCommand({ state: buildState() })), ForbiddenException);

    expect(createChannelEndpoint.execute.called).to.equal(false);
  });

  it('attaches the endpoint when the state was signed by the target environment', async () => {
    await usecase.execute(
      buildCommand({
        state: buildState({
          integrationIdentifier: 'victim-slack',
          subscriberVerified: true,
        }),
      })
    );

    expect(createChannelEndpoint.execute.calledOnce).to.equal(true);
    expect(createChannelEndpoint.execute.firstCall.args[0]).to.include({
      environmentId: ENVIRONMENT_ID,
      subscriberId: SUBSCRIBER_ID,
    });
  });

  it('routes on the signed state rather than the query string', async () => {
    await usecase.execute(
      buildCommand({
        environmentId: 'ffffffffffffffffffffffff',
        integrationIdentifier: 'attacker-supplied',
        state: buildState({
          integrationIdentifier: 'victim-slack',
          subscriberVerified: true,
        }),
      })
    );

    expect(integrationRepository.findOne.firstCall.args[0]).to.include({
      _environmentId: ENVIRONMENT_ID,
      identifier: 'victim-slack',
    });
  });

  it('rejects a state this API did not sign, including the API-key HMAC state minted before NovuTokens', async () => {
    await expectRejection(usecase.execute(buildCommand({ state: buildApiKeyHmacState() })), BadRequestException);

    expect(createChannelEndpoint.execute.called).to.equal(false);
  });

  it('rejects a state minted for a different subscriber', async () => {
    await expectRejection(
      usecase.execute(buildCommand({ state: buildState({ subscriberId: 'someone-else' }) })),
      BadRequestException
    );

    expect(createChannelEndpoint.execute.called).to.equal(false);
  });

  it('completes an HMAC-protected flow from a state that says the subscriber was verified', async () => {
    await usecase.execute(buildCommand({ state: buildState({ subscriberVerified: true }) }));

    expect(createChannelEndpoint.execute.calledOnce).to.equal(true);
  });

  it('rejects an HMAC-protected flow whose state does not say the subscriber was verified', async () => {
    await expectRejection(usecase.execute(buildCommand({ state: buildState() })), BadRequestException);

    expect(createChannelEndpoint.execute.called).to.equal(false);
  });

  it('does not take a query hash in place of the verification a signed state lacks', async () => {
    await expectRejection(
      usecase.execute(buildCommand({ state: buildState(), hmacHash: createHash(API_KEY, SUBSCRIBER_ID) as string })),
      BadRequestException
    );

    expect(createChannelEndpoint.execute.called).to.equal(false);
  });

  it('completes a stateless HMAC-protected callback with a valid hash in the query', async () => {
    await usecase.execute(buildCommand({ hmacHash: createHash(API_KEY, SUBSCRIBER_ID) as string }));

    expect(createChannelEndpoint.execute.calledOnce).to.equal(true);
  });

  it('still accepts a stateless callback for allowlisted legacy organizations', async () => {
    stubHmacRequiredEnabled(false);
    stubIntegration({ clientId: 'victim-client-id', secretKey: 'victim-secret' });

    await usecase.execute(buildCommand());

    expect(createChannelEndpoint.execute.calledOnce).to.equal(true);
  });

  it('blocks a stateless callback for new organizations without a valid HMAC hash', async () => {
    await expectRejection(usecase.execute(buildCommand()), BadRequestException);

    expect(createChannelEndpoint.execute.called).to.equal(false);
  });

  it('completes a verified flow after the API key that started it is rotated', async () => {
    apiKeyRevocationService.getSigningKeys.resolves(['rotated-api-key']);

    await usecase.execute(buildCommand({ state: buildState({ subscriberVerified: true }) }));

    expect(createChannelEndpoint.execute.calledOnce).to.equal(true);
  });

  it('rejects a hash signed with a key the revocation policy stops from signing', async () => {
    apiKeyRevocationService.getSigningKeys.resolves([]);

    await expectRejection(
      usecase.execute(buildCommand({ hmacHash: createHash(API_KEY, SUBSCRIBER_ID) as string })),
      BadRequestException
    );

    expect(createChannelEndpoint.execute.called).to.equal(false);
    expect(apiKeyRevocationService.getSigningKeys.firstCall.args[0]).to.deep.include({
      organizationId: ORGANIZATION_ID,
      environmentId: ENVIRONMENT_ID,
    });
  });
});

async function expectRejection(promise: Promise<unknown>, errorType: unknown) {
  try {
    await promise;
  } catch (error) {
    expect(error).to.be.instanceOf(errorType as never);

    return;
  }

  throw new Error('Expected the promise to reject');
}

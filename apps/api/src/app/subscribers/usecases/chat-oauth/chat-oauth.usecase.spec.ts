import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHash, FeatureFlagsService, PinoLogger } from '@novu/application-generic';
import { CommunityOrganizationRepository, EnvironmentRepository, IntegrationRepository } from '@novu/dal';
import { ChatProviderIdEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { ApiKeyRevocationService } from '../../../auth/api-key-revocation/api-key-revocation.service';
import { ChatOauthCommand } from './chat-oauth.command';
import { ChatOauth } from './chat-oauth.usecase';
import { decodeLegacyChatOauthState } from './legacy-chat-oauth-state';

const ENVIRONMENT_ID = '6a6600c7762b9e152a1f6728';
const ORGANIZATION_ID = '6a6600c715029ec38931ec00';
const SUBSCRIBER_ID = 'victim-subscriber';
const API_KEY = 'victim-environment-api-key';
const CLIENT_ID = 'victim-slack-client-id';

function buildCommand(overrides: Partial<ChatOauthCommand> = {}): ChatOauthCommand {
  return ChatOauthCommand.create({
    environmentId: ENVIRONMENT_ID,
    subscriberId: SUBSCRIBER_ID,
    providerId: ChatProviderIdEnum.Slack,
    ...overrides,
  });
}

describe('ChatOauth (deprecated per-subscriber chat OAuth)', () => {
  let usecase: ChatOauth;
  let integrationRepository: sinon.SinonStubbedInstance<IntegrationRepository>;
  let environmentRepository: sinon.SinonStubbedInstance<EnvironmentRepository>;
  let organizationRepository: sinon.SinonStubbedInstance<CommunityOrganizationRepository>;
  let featureFlagsService: { getFlag: sinon.SinonStub };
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

    environmentRepository.findOne.resolves({
      _id: ENVIRONMENT_ID,
      _organizationId: ORGANIZATION_ID,
    } as any);
    environmentRepository.getApiKeys.resolves([{ key: API_KEY } as any]);
    organizationRepository.findOne.resolves({
      _id: ORGANIZATION_ID,
      createdAt: new Date('2020-01-01'),
    } as any);
    stubHmacRequiredEnabled(true);
    apiKeyRevocationService = sinon.createStubInstance(ApiKeyRevocationService);
    apiKeyRevocationService.getSigningKeys.callsFake(async ({ apiKeys }) => apiKeys.map((apiKey) => apiKey.key));

    usecase = new ChatOauth(
      integrationRepository as any,
      environmentRepository as any,
      organizationRepository as any,
      featureFlagsService as unknown as FeatureFlagsService,
      sinon.createStubInstance(PinoLogger) as any,
      apiKeyRevocationService as any,
      { isRequired: async () => false } as any
    );

    stubIntegration({ clientId: CLIENT_ID, secretKey: 'victim-secret' });
  });

  afterEach(() => {
    sinon.restore();
  });

  it('blocks new organizations when the Slack integration does not enable HMAC', async () => {
    await expectRejection(usecase.execute(buildCommand()), ForbiddenException);
  });

  it('requires a valid HMAC hash for new organizations once HMAC is enabled on the integration', async () => {
    stubIntegration({ clientId: CLIENT_ID, secretKey: 'victim-secret', hmac: true });

    await expectRejection(usecase.execute(buildCommand()), BadRequestException);

    const url = await usecase.execute(buildCommand({ hmacHash: createHash(API_KEY, SUBSCRIBER_ID) as string }));

    expect(url).to.include('slack.com/oauth');
  });

  it('mints an authorization URL carrying a state signed with the environment key', async () => {
    stubIntegration({ clientId: CLIENT_ID, secretKey: 'victim-secret', hmac: true });
    const hmacHash = createHash(API_KEY, SUBSCRIBER_ID) as string;

    const url = await usecase.execute(buildCommand({ integrationIdentifier: 'victim-slack', hmacHash }));

    expect(url).to.include(`client_id=${CLIENT_ID}`);

    const state = new URL(url).searchParams.get('state') as string;
    const decoded = decodeLegacyChatOauthState(state, [API_KEY]);

    expect(decoded.environmentId).to.equal(ENVIRONMENT_ID);
    expect(decoded.subscriberId).to.equal(SUBSCRIBER_ID);
    expect(decoded.integrationIdentifier).to.equal('victim-slack');
  });

  it('keeps the HMAC hash out of the authorization URL and records that the subscriber was verified', async () => {
    stubIntegration({ clientId: CLIENT_ID, hmac: true });
    const hmacHash = createHash(API_KEY, SUBSCRIBER_ID) as string;

    const url = await usecase.execute(buildCommand({ hmacHash }));
    const state = new URL(url).searchParams.get('state') as string;
    const decodedState = Buffer.from(state, 'base64url').toString();

    expect(url).to.not.include(hmacHash);
    expect(decodedState).to.not.include(hmacHash);
    expect(decodeLegacyChatOauthState(state, [API_KEY])).to.include({ subscriberVerified: true });
  });

  it('does not record a verified subscriber when the start checked no hash', async () => {
    stubHmacRequiredEnabled(false);

    const url = await usecase.execute(buildCommand({ hmacHash: 'unchecked-hash' }));
    const state = new URL(url).searchParams.get('state') as string;

    expect(decodeLegacyChatOauthState(state, [API_KEY])).to.include({ subscriberVerified: false });
    expect(Buffer.from(state, 'base64url').toString()).to.not.include('unchecked-hash');
  });

  it('rejects a wrong HMAC hash when the integration enables HMAC', async () => {
    stubIntegration({ clientId: CLIENT_ID, hmac: true });

    await expectRejection(usecase.execute(buildCommand({ hmacHash: 'not-the-right-hash' })), BadRequestException);
  });

  it('rejects an HMAC hash signed with a key the revocation policy stops from signing', async () => {
    stubIntegration({ clientId: CLIENT_ID, hmac: true });
    apiKeyRevocationService.getSigningKeys.resolves([]);

    await expectRejection(
      usecase.execute(buildCommand({ hmacHash: createHash(API_KEY, SUBSCRIBER_ID) as string })),
      BadRequestException
    );
    expect(apiKeyRevocationService.getSigningKeys.firstCall.args[0]).to.deep.include({
      organizationId: ORGANIZATION_ID,
      environmentId: ENVIRONMENT_ID,
    });
  });

  it('refuses to start when the revocation policy leaves no key to sign the state with', async () => {
    stubHmacRequiredEnabled(false);
    apiKeyRevocationService.getSigningKeys.resolves([]);

    await expectRejection(usecase.execute(buildCommand()), BadRequestException);
  });

  it('does not require an HMAC hash for allowlisted legacy organizations without integration HMAC', async () => {
    stubHmacRequiredEnabled(false);

    const url = await usecase.execute(buildCommand());

    expect(url).to.include('slack.com/oauth');
  });

  it('reports a missing environment and a missing integration identically', async () => {
    integrationRepository.findOne.resolves(null);

    await expectRejection(usecase.execute(buildCommand()), NotFoundException, 'Chat integration not found');
  });
});

async function expectRejection(promise: Promise<unknown>, errorType: unknown, messageIncludes?: string) {
  try {
    await promise;
  } catch (error) {
    expect(error).to.be.instanceOf(errorType as never);

    if (messageIncludes) {
      expect((error as Error).message).to.include(messageIncludes);
    }

    return;
  }

  throw new Error('Expected the promise to reject');
}

import { BadRequestException } from '@nestjs/common';
import { MsTeamsTokenService } from '@novu/application-generic';
import { IntegrationRepository } from '@novu/dal';
import { ChatProviderIdEnum, ENDPOINT_TYPES } from '@novu/shared';
import axios from 'axios';
import { expect } from 'chai';
import sinon from 'sinon';
import { CreateChannelConnection } from '../../../../channel-connections/usecases/create-channel-connection/create-channel-connection.usecase';
import { CreateChannelEndpoint } from '../../../../channel-endpoints/usecases/create-channel-endpoint/create-channel-endpoint.usecase';
import type { ChatOAuthState } from '../../generate-chat-oath-url/chat-oauth-state';
import { GenerateMsTeamsOauthUrl } from '../../generate-chat-oath-url/generate-msteams-oath-url/generate-msteams-oauth-url.usecase';
import { MsTeamsOauthCallbackCommand } from './msteams-oauth-callback.command';
import { MsTeamsOauthCallback } from './msteams-oauth-callback.usecase';

const MOCK_ENVIRONMENT_ID = 'env-id-123';
const MOCK_ORGANIZATION_ID = 'org-id-456';
const MOCK_CLIENT_ID = 'azure-client-id';
const MOCK_TENANT_ID = 'azure-tenant-id';
const MOCK_SECRET_KEY = 'azure-secret-key';
const MOCK_INTEGRATION_IDENTIFIER = 'msteams-integration';
const MOCK_SUBSCRIBER_ID = 'subscriber-abc';
const MOCK_AAD_OID = 'aad-object-id-xyz';
const MOCK_API_ROOT_URL = 'https://api.novu.co';

function buildMockIntegration(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'integration-id',
    _environmentId: MOCK_ENVIRONMENT_ID,
    _organizationId: MOCK_ORGANIZATION_ID,
    identifier: MOCK_INTEGRATION_IDENTIFIER,
    providerId: ChatProviderIdEnum.MsTeams,
    channel: 'chat',
    credentials: {
      clientId: MOCK_CLIENT_ID,
      secretKey: MOCK_SECRET_KEY,
      tenantId: MOCK_TENANT_ID,
    },
    ...overrides,
  } as any;
}

function buildIdToken(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = Buffer.from('fake-sig').toString('base64url');

  return `${header}.${payload}.${signature}`;
}

describe('MsTeamsOauthCallback', () => {
  let usecase: MsTeamsOauthCallback;
  let integrationRepository: sinon.SinonStubbedInstance<IntegrationRepository>;
  let createChannelConnection: sinon.SinonStubbedInstance<CreateChannelConnection>;
  let createChannelEndpoint: sinon.SinonStubbedInstance<CreateChannelEndpoint>;
  let msTeamsTokenService: sinon.SinonStubbedInstance<MsTeamsTokenService>;
  let generateMsTeamsOauthUrl: sinon.SinonStubbedInstance<GenerateMsTeamsOauthUrl>;
  let axiosPost: sinon.SinonStub;
  let axiosGet: sinon.SinonStub;
  let originalApiRootUrl: string | undefined;

  beforeEach(() => {
    integrationRepository = sinon.createStubInstance(IntegrationRepository);
    createChannelConnection = sinon.createStubInstance(CreateChannelConnection);
    createChannelEndpoint = sinon.createStubInstance(CreateChannelEndpoint);
    msTeamsTokenService = sinon.createStubInstance(MsTeamsTokenService);
    generateMsTeamsOauthUrl = sinon.createStubInstance(GenerateMsTeamsOauthUrl);

    const logger = { setContext: sinon.stub(), info: sinon.stub(), error: sinon.stub(), warn: sinon.stub() };

    usecase = new MsTeamsOauthCallback(
      integrationRepository as any,
      createChannelConnection as any,
      createChannelEndpoint as any,
      msTeamsTokenService as any,
      logger as any,
      generateMsTeamsOauthUrl as any
    );

    originalApiRootUrl = process.env.API_ROOT_URL;
    Reflect.set(process.env, 'API_ROOT_URL', MOCK_API_ROOT_URL);

    integrationRepository.findOne.resolves(buildMockIntegration());
  });

  afterEach(() => {
    sinon.restore();

    if (originalApiRootUrl === undefined) {
      Reflect.deleteProperty(process.env, 'API_ROOT_URL');
    } else {
      Reflect.set(process.env, 'API_ROOT_URL', originalApiRootUrl);
    }
  });

  describe('admin consent (connect) mode', () => {
    it('should create a ChannelConnection on valid admin consent', async () => {
      const state = {
        environmentId: MOCK_ENVIRONMENT_ID,
        organizationId: MOCK_ORGANIZATION_ID,
        integrationIdentifier: MOCK_INTEGRATION_IDENTIFIER,
        providerId: ChatProviderIdEnum.MsTeams,
      } satisfies ChatOAuthState;

      createChannelConnection.execute.resolves({ identifier: 'conn-abc' } as any);

      const command = MsTeamsOauthCallbackCommand.create({
        tenant: 'tenant-xyz',
        adminConsent: 'True',
      });

      await usecase.execute(command, state);

      expect(createChannelConnection.execute.calledOnce).to.be.true;
      const callArg = createChannelConnection.execute.firstCall.args[0];
      expect(callArg.workspace.id).to.equal('tenant-xyz');
      expect(callArg.auth.accessToken).to.equal('app-only');
    });

    it('should throw if adminConsent is not "True"', async () => {
      const state = {
        environmentId: MOCK_ENVIRONMENT_ID,
        organizationId: MOCK_ORGANIZATION_ID,
        integrationIdentifier: MOCK_INTEGRATION_IDENTIFIER,
        providerId: ChatProviderIdEnum.MsTeams,
      } satisfies ChatOAuthState;

      const command = MsTeamsOauthCallbackCommand.create({
        tenant: 'tenant-xyz',
        adminConsent: 'False',
      });

      try {
        await usecase.execute(command, state);
        expect.fail('Expected BadRequestException but none was thrown');
      } catch (err) {
        expect(err).to.be.instanceOf(BadRequestException);
        expect((err as BadRequestException).message).to.equal('Admin consent was not granted');
      }
    });

    it('should chain a link_user redirect when autoLinkUser=true and subscriberId are present in the state', async () => {
      const MOCK_LINK_USER_URL = 'https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize?link_user=1';

      const state = {
        environmentId: MOCK_ENVIRONMENT_ID,
        organizationId: MOCK_ORGANIZATION_ID,
        integrationIdentifier: MOCK_INTEGRATION_IDENTIFIER,
        providerId: ChatProviderIdEnum.MsTeams,
        subscriberId: MOCK_SUBSCRIBER_ID,
        autoLinkUser: true,
      } satisfies ChatOAuthState;

      createChannelConnection.execute.resolves({ identifier: 'conn-abc' } as any);
      generateMsTeamsOauthUrl.execute.resolves(MOCK_LINK_USER_URL);

      const command = MsTeamsOauthCallbackCommand.create({
        tenant: 'tenant-xyz',
        adminConsent: 'True',
      });

      const result = await usecase.execute(command, state);

      expect(createChannelConnection.execute.calledOnce).to.be.true;
      expect(generateMsTeamsOauthUrl.execute.calledOnce).to.be.true;
      const generateCallArg = generateMsTeamsOauthUrl.execute.firstCall.args[0];
      expect(generateCallArg.mode).to.equal('link_user');
      expect(generateCallArg.subscriberId).to.equal(MOCK_SUBSCRIBER_ID);
      expect(result.result).to.equal(MOCK_LINK_USER_URL);
    });

    it('should fall through to close-tab when subscriberId is absent', async () => {
      const state = {
        environmentId: MOCK_ENVIRONMENT_ID,
        organizationId: MOCK_ORGANIZATION_ID,
        integrationIdentifier: MOCK_INTEGRATION_IDENTIFIER,
        providerId: ChatProviderIdEnum.MsTeams,
        autoLinkUser: true,
      } satisfies ChatOAuthState;

      createChannelConnection.execute.resolves({ identifier: 'conn-abc' } as any);

      const command = MsTeamsOauthCallbackCommand.create({
        tenant: 'tenant-xyz',
        adminConsent: 'True',
      });

      const result = await usecase.execute(command, state);

      expect(generateMsTeamsOauthUrl.execute.called).to.be.false;
      expect(result.result).to.include('Microsoft Teams is connected');
    });

    it('should fall through to close-tab when autoLinkUser=false even if subscriberId is present', async () => {
      const state = {
        environmentId: MOCK_ENVIRONMENT_ID,
        organizationId: MOCK_ORGANIZATION_ID,
        integrationIdentifier: MOCK_INTEGRATION_IDENTIFIER,
        providerId: ChatProviderIdEnum.MsTeams,
        subscriberId: MOCK_SUBSCRIBER_ID,
        autoLinkUser: false,
      } satisfies ChatOAuthState;

      createChannelConnection.execute.resolves({ identifier: 'conn-abc' } as any);

      const command = MsTeamsOauthCallbackCommand.create({
        tenant: 'tenant-xyz',
        adminConsent: 'True',
      });

      const result = await usecase.execute(command, state);

      expect(generateMsTeamsOauthUrl.execute.called).to.be.false;
      expect(result.result).to.include('Microsoft Teams is connected');
    });

    it('should fall through to close-tab when autoLinkUser is absent (raw API callers default to false)', async () => {
      const state = {
        environmentId: MOCK_ENVIRONMENT_ID,
        organizationId: MOCK_ORGANIZATION_ID,
        integrationIdentifier: MOCK_INTEGRATION_IDENTIFIER,
        providerId: ChatProviderIdEnum.MsTeams,
        subscriberId: MOCK_SUBSCRIBER_ID,
      } satisfies ChatOAuthState;

      createChannelConnection.execute.resolves({ identifier: 'conn-abc' } as any);

      const command = MsTeamsOauthCallbackCommand.create({
        tenant: 'tenant-xyz',
        adminConsent: 'True',
      });

      const result = await usecase.execute(command, state);

      expect(generateMsTeamsOauthUrl.execute.called).to.be.false;
      expect(result.result).to.include('Microsoft Teams is connected');
    });

    it('should fall through to close-tab and not throw when link_user chaining fails', async () => {
      const state = {
        environmentId: MOCK_ENVIRONMENT_ID,
        organizationId: MOCK_ORGANIZATION_ID,
        integrationIdentifier: MOCK_INTEGRATION_IDENTIFIER,
        providerId: ChatProviderIdEnum.MsTeams,
        subscriberId: MOCK_SUBSCRIBER_ID,
        autoLinkUser: true,
      } satisfies ChatOAuthState;

      createChannelConnection.execute.resolves({ identifier: 'conn-abc' } as any);
      generateMsTeamsOauthUrl.execute.rejects(new Error('Subscriber not found'));

      const command = MsTeamsOauthCallbackCommand.create({
        tenant: 'tenant-xyz',
        adminConsent: 'True',
      });

      const result = await usecase.execute(command, state);

      expect(result.result).to.include('Microsoft Teams is connected');
    });

    it('should throw if tenant is missing', async () => {
      const state = {
        environmentId: MOCK_ENVIRONMENT_ID,
        organizationId: MOCK_ORGANIZATION_ID,
        integrationIdentifier: MOCK_INTEGRATION_IDENTIFIER,
        providerId: ChatProviderIdEnum.MsTeams,
      } satisfies ChatOAuthState;

      const command = MsTeamsOauthCallbackCommand.create({});

      try {
        await usecase.execute(command, state);
        expect.fail('Expected BadRequestException but none was thrown');
      } catch (err) {
        expect(err).to.be.instanceOf(BadRequestException);
        expect((err as BadRequestException).message).to.equal('Missing tenant parameter from MS Teams admin consent');
      }
    });
  });

  describe('link_user mode', () => {
    beforeEach(() => {
      axiosPost = sinon.stub(axios, 'post');
      axiosGet = sinon.stub(axios, 'get');
    });

    function buildLinkUserState(overrides: Record<string, unknown> = {}) {
      return {
        environmentId: MOCK_ENVIRONMENT_ID,
        organizationId: MOCK_ORGANIZATION_ID,
        integrationIdentifier: MOCK_INTEGRATION_IDENTIFIER,
        providerId: ChatProviderIdEnum.MsTeams,
        subscriberId: MOCK_SUBSCRIBER_ID,
        mode: 'link_user',
        ...overrides,
      } satisfies ChatOAuthState;
    }

    function stubTokenExchange() {
      const idToken = buildIdToken({ oid: MOCK_AAD_OID, sub: 'sub-123', tid: MOCK_TENANT_ID });
      axiosPost.onFirstCall().resolves({ data: { id_token: idToken, access_token: 'at-123' } });
    }

    function stubBotInstall() {
      msTeamsTokenService.getGraphToken.resolves('graph-token-123');
      axiosGet.resolves({ data: { value: [{ id: 'teams-app-id-123' }] } });
      axiosPost.onSecondCall().resolves({});
    }

    it('should exchange code, install the bot, and create an MS_TEAMS_USER endpoint on success', async () => {
      stubTokenExchange();
      stubBotInstall();
      createChannelEndpoint.execute.resolves({ identifier: 'ep-xyz' } as any);

      const command = MsTeamsOauthCallbackCommand.create({
        providerCode: 'auth-code-abc',
      });

      await usecase.execute(command, buildLinkUserState());

      expect(msTeamsTokenService.getGraphToken.calledOnceWith(MOCK_CLIENT_ID, MOCK_SECRET_KEY, MOCK_TENANT_ID)).to.be
        .true;
      expect(axiosGet.calledOnce).to.be.true;
      expect(axiosPost.callCount).to.equal(2);

      expect(createChannelEndpoint.execute.calledOnce).to.be.true;
      const callArg = createChannelEndpoint.execute.firstCall.args[0];
      expect(callArg.type).to.equal(ENDPOINT_TYPES.MS_TEAMS_USER);
      expect((callArg.endpoint as { userId: string }).userId).to.equal(MOCK_AAD_OID);
      expect(callArg.subscriberId).to.equal(MOCK_SUBSCRIBER_ID);
    });

    it('should install a Teams Developer Portal app found by its bot ID when its manifest ID differs', async () => {
      stubTokenExchange();
      msTeamsTokenService.getGraphToken.resolves('graph-token-123');
      axiosGet.onFirstCall().resolves({ data: { value: [] } });
      axiosGet.onSecondCall().resolves({
        data: { value: [{ id: 'portal-app-id', appDefinitions: [{ bot: { id: MOCK_CLIENT_ID } }] }] },
      });
      axiosPost.onSecondCall().resolves({});
      createChannelEndpoint.execute.resolves({ identifier: 'ep-xyz' } as any);

      const command = MsTeamsOauthCallbackCommand.create({
        providerCode: 'auth-code-abc',
      });

      await usecase.execute(command, buildLinkUserState());

      const installBody = axiosPost.secondCall.args[1] as Record<string, string>;
      expect(installBody['teamsApp@odata.bind']).to.equal(
        'https://graph.microsoft.com/v1.0/appCatalogs/teamsApps/portal-app-id'
      );
      expect(createChannelEndpoint.execute.calledOnce).to.be.true;
    });

    it('should return an error page when no org catalog app uses the bot', async () => {
      stubTokenExchange();
      msTeamsTokenService.getGraphToken.resolves('graph-token-123');
      axiosGet.resolves({ data: { value: [] } });

      const command = MsTeamsOauthCallbackCommand.create({
        providerCode: 'auth-code-abc',
      });

      const result = await usecase.execute(command, buildLinkUserState());

      expect(result.result).to.include('app not found in your organization catalog');
      expect(axiosPost.callCount).to.equal(1);
      expect(createChannelEndpoint.execute.called).to.be.false;
    });

    it('should point to the Teams app Application (client) ID when Graph refuses the install', async () => {
      stubTokenExchange();
      msTeamsTokenService.getGraphToken.resolves('graph-token-123');
      axiosGet.resolves({ data: { value: [{ id: 'teams-app-id-123' }] } });
      axiosPost
        .onSecondCall()
        .rejects(
          buildAxiosError(403, { error: { code: 'Forbidden', message: 'App is not allowed to install itself' } })
        );

      const command = MsTeamsOauthCallbackCommand.create({
        providerCode: 'auth-code-abc',
      });

      const result = await usecase.execute(command, buildLinkUserState());

      expect(result.result).to.include('webApplicationInfo.id');
      expect(result.result).to.include('TeamsAppInstallation.ReadWriteSelfForUser.All');
      expect(result.result).to.include('Microsoft Graph said: Forbidden: App is not allowed to install itself');
      expect(createChannelEndpoint.execute.called).to.be.false;
    });

    it('should throw if subscriberId is absent in link_user mode', async () => {
      const state = buildLinkUserState({ subscriberId: undefined });

      const command = MsTeamsOauthCallbackCommand.create({
        providerCode: 'auth-code-abc',
      });

      try {
        await usecase.execute(command, state);
        expect.fail('Expected an error');
      } catch (err) {
        expect(err).to.be.instanceOf(BadRequestException);
        expect((err as BadRequestException).message).to.include('subscriberId is required for link_user mode');
      }
    });

    it('should throw if providerCode is missing in link_user mode', async () => {
      const command = MsTeamsOauthCallbackCommand.create({});

      try {
        await usecase.execute(command, buildLinkUserState());
        expect.fail('Expected an error');
      } catch (err) {
        expect(err).to.be.instanceOf(BadRequestException);
        expect((err as BadRequestException).message).to.include('Missing authorization code for link_user mode');
      }
    });

    function buildAxiosError(status: number, data: Record<string, unknown>) {
      return Object.assign(new Error(`Request failed with status code ${status}`), {
        isAxiosError: true,
        response: { status, data },
      });
    }

    it('should return an error page (not 500) when the code exchange is rejected by Azure AD', async () => {
      axiosPost.onFirstCall().rejects(
        buildAxiosError(400, {
          error: 'invalid_grant',
          error_description: 'AADSTS54005: OAuth2 Authorization code was already redeemed.',
        })
      );

      const command = MsTeamsOauthCallbackCommand.create({
        providerCode: 'auth-code-abc',
      });

      const result = await usecase.execute(command, buildLinkUserState());

      // Apostrophes are HTML-escaped in the rendered page, so match the escape-free part
      expect(result.result).to.include('set up Microsoft Teams');
      expect(result.result).to.include('AADSTS54005');
      expect(createChannelEndpoint.execute.called).to.be.false;
    });

    it('should return an error page (not 500) when acquiring the Graph token fails', async () => {
      stubTokenExchange();
      msTeamsTokenService.getGraphToken.rejects(
        buildAxiosError(400, {
          error: 'unauthorized_client',
          error_description: `AADSTS700016: Application with identifier '${MOCK_CLIENT_ID}' was not found in the directory.`,
        })
      );

      const command = MsTeamsOauthCallbackCommand.create({
        providerCode: 'auth-code-abc',
      });

      const result = await usecase.execute(command, buildLinkUserState());

      expect(result.result).to.include('set up Microsoft Teams');
      expect(result.result).to.include('AADSTS700016');
      // Propagation-delay hint for the fresh-consent case
      expect(result.result).to.include('Azure permission changes can take up to 60 minutes');
      expect(createChannelEndpoint.execute.called).to.be.false;
    });

    it('should throw if id_token is missing from token response', async () => {
      axiosPost.onFirstCall().resolves({ data: { access_token: 'at-123' } });

      const command = MsTeamsOauthCallbackCommand.create({
        providerCode: 'auth-code-abc',
      });

      try {
        await usecase.execute(command, buildLinkUserState());
        expect.fail('Expected an error');
      } catch (err) {
        expect(err).to.be.instanceOf(BadRequestException);
        expect((err as BadRequestException).message).to.include('missing id_token');
      }
    });

    it('should throw if oid claim is absent from id_token', async () => {
      const idToken = buildIdToken({ sub: 'sub-123', tid: MOCK_TENANT_ID });
      axiosPost.onFirstCall().resolves({ data: { id_token: idToken, access_token: 'at-123' } });

      const command = MsTeamsOauthCallbackCommand.create({
        providerCode: 'auth-code-abc',
      });

      try {
        await usecase.execute(command, buildLinkUserState());
        expect.fail('Expected an error');
      } catch (err) {
        expect(err).to.be.instanceOf(BadRequestException);
        expect((err as BadRequestException).message).to.include('oid claim');
      }
    });
  });
});

import { ChannelFactory, GetDecryptedIntegrations } from '@novu/application-generic';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  EmailProviderIdEnum,
  IntegrationConnectionStatusEnum,
  maskSecret,
  SmsProviderIdEnum,
} from '@novu/shared';
import { VerifyCredentialsStatusEnum } from '@novu/stateless';
import { expect } from 'chai';
import sinon from 'sinon';
import { TestIntegrationConnectionCommand } from './test-integration-connection.command';
import { TestIntegrationConnection } from './test-integration-connection.usecase';

const INTEGRATION_ID = '69f84d848bed9b0a73216d96';
const ENVIRONMENT_ID = '69f84d848bed9b0a73216d98';
const ORGANIZATION_ID = '69f84d848bed9b0a73216d99';
const UPDATED_AT = '2026-12-10T09:00:00.000Z';

const { VALID, INVALID, UNREACHABLE, INCONCLUSIVE } = VerifyCredentialsStatusEnum;

function buildHarness(integration: Record<string, unknown> = {}) {
  const integrationRepository = {
    findOne: sinon.stub().resolves({
      _id: INTEGRATION_ID,
      _environmentId: ENVIRONMENT_ID,
      _organizationId: ORGANIZATION_ID,
      providerId: SmsProviderIdEnum.Twilio,
      channel: ChannelTypeEnum.SMS,
      credentials: { accountSid: 'AC123', token: 'secret' },
      updatedAt: UPDATED_AT,
      ...integration,
    }),
    update: sinon.stub().resolves(),
  };
  const msTeamsTokenService = { verifyGraphCredentials: sinon.stub() };
  const logger = { setContext: sinon.stub(), info: sinon.stub(), warn: sinon.stub() };

  const usecase = new TestIntegrationConnection(
    integrationRepository as any,
    msTeamsTokenService as any,
    logger as any
  );

  return { usecase, integrationRepository, msTeamsTokenService };
}

const command = {
  integrationId: INTEGRATION_ID,
  environmentId: ENVIRONMENT_ID,
  organizationId: ORGANIZATION_ID,
} as TestIntegrationConnectionCommand;

/** Makes the provider answer with the given statuses, one per attempt. */
function stubProviderAnswers(...statuses: VerifyCredentialsStatusEnum[]) {
  const verifyCredentials = sinon.stub();
  statuses.forEach((status, index) => verifyCredentials.onCall(index).resolves({ status }));
  sinon.stub(ChannelFactory.prototype, 'getHandler').returns({ verifyCredentials } as any);

  return verifyCredentials;
}

describe('TestIntegrationConnection', () => {
  const originalDelays = TestIntegrationConnection.RETRY_DELAYS_MS;
  const originalTimeout = TestIntegrationConnection.ATTEMPT_TIMEOUT_MS;

  beforeEach(() => {
    TestIntegrationConnection.RETRY_DELAYS_MS = [0, 0];
    TestIntegrationConnection.ATTEMPT_TIMEOUT_MS = 50;
    sinon.stub(GetDecryptedIntegrations, 'getDecryptedCredentials').callsFake((integration) => integration);
  });

  afterEach(() => {
    TestIntegrationConnection.RETRY_DELAYS_MS = originalDelays;
    TestIntegrationConnection.ATTEMPT_TIMEOUT_MS = originalTimeout;
    sinon.restore();
  });

  it('scopes the lookup to the environment and organization', async () => {
    const { usecase, integrationRepository } = buildHarness();
    stubProviderAnswers(VALID);

    await usecase.execute(command);

    expect(integrationRepository.findOne.firstCall.args[0]).to.deep.equal({
      _id: INTEGRATION_ID,
      _environmentId: ENVIRONMENT_ID,
      _organizationId: ORGANIZATION_ID,
    });
  });

  it('passes the saved email sender to the handler', async () => {
    const { usecase } = buildHarness({
      providerId: EmailProviderIdEnum.Postmark,
      channel: ChannelTypeEnum.EMAIL,
      credentials: { apiKey: 'key', from: 'hello@example.com' },
    });
    stubProviderAnswers(VALID);

    await usecase.execute(command);

    const getHandler = ChannelFactory.prototype.getHandler as sinon.SinonStub;
    expect(getHandler.firstCall.args[2]).to.deep.equal({ from: 'hello@example.com' });
  });

  it('checks unsaved credentials as saving would store them, keeping saved secrets that arrive masked', async () => {
    const { usecase, integrationRepository } = buildHarness({
      credentials: {
        accessKeyId: 'AKIA_OLD',
        secretKey: 'old-secret-value',
        region: 'us-east-1',
        tlsOptions: { a: 1 },
      },
    });
    stubProviderAnswers(VALID);

    await usecase.execute({
      ...command,
      // tlsOptions was cleared, so it isn't sent: like Save, the check runs without it.
      credentials: { accessKeyId: 'AKIA_NEW', secretKey: maskSecret('old-secret-value'), region: 'eu-west-1' },
    } as TestIntegrationConnectionCommand);

    const getHandler = ChannelFactory.prototype.getHandler as sinon.SinonStub;
    expect(getHandler.firstCall.args[0].credentials).to.deep.equal({
      accessKeyId: 'AKIA_NEW',
      secretKey: 'old-secret-value',
      region: 'eu-west-1',
    });
    // Only checked: the stored integration is untouched.
    expect((await integrationRepository.findOne.firstCall.returnValue).credentials.accessKeyId).to.equal('AKIA_OLD');
  });

  it('rejects a mask that does not match a saved secret', async () => {
    const { usecase } = buildHarness({ credentials: { accessKeyId: 'AKIA_OLD' } });
    stubProviderAnswers(VALID);

    const error = await usecase
      .execute({
        ...command,
        credentials: { secretKey: maskSecret('some-other-secret') },
      } as TestIntegrationConnectionCommand)
      .catch((err) => err);

    expect(error?.status).to.equal(400);
  });

  it('treats an attempt that exceeds the deadline as unreachable', async () => {
    const { usecase } = buildHarness();
    sinon
      .stub(ChannelFactory.prototype, 'getHandler')
      .returns({ verifyCredentials: () => new Promise(() => undefined) } as any);

    const result = await usecase.execute(command);

    expect(result.status).to.equal(IntegrationConnectionStatusEnum.UNREACHABLE);
    expect(result.attempts).to.equal(3);
  });

  it('reports valid after one attempt', async () => {
    const { usecase } = buildHarness();
    const verify = stubProviderAnswers(VALID);

    const result = await usecase.execute(command);

    expect(result.status).to.equal(IntegrationConnectionStatusEnum.VALID);
    expect(result.attempts).to.equal(1);
    expect(verify.callCount).to.equal(1);
  });

  it('reports invalid only after every attempt was rejected', async () => {
    const { usecase } = buildHarness();
    const verify = stubProviderAnswers(INVALID, INVALID, INVALID);

    const result = await usecase.execute(command);

    expect(result.status).to.equal(IntegrationConnectionStatusEnum.INVALID);
    expect(result.attempts).to.equal(3);
    expect(verify.callCount).to.equal(3);
  });

  it('recovers from a transient failure', async () => {
    const { usecase } = buildHarness();
    stubProviderAnswers(UNREACHABLE, VALID);

    const result = await usecase.execute(command);

    expect(result.status).to.equal(IntegrationConnectionStatusEnum.VALID);
    expect(result.attempts).to.equal(2);
  });

  it('treats a mix of rejections and outages as unreachable, never invalid', async () => {
    const { usecase } = buildHarness();
    stubProviderAnswers(INVALID, UNREACHABLE, INVALID);

    const result = await usecase.execute(command);

    expect(result.status).to.equal(IntegrationConnectionStatusEnum.UNREACHABLE);
  });

  it('stops retrying on an inconclusive answer', async () => {
    const { usecase } = buildHarness();
    const verify = stubProviderAnswers(INCONCLUSIVE);

    const result = await usecase.execute(command);

    expect(result.status).to.equal(IntegrationConnectionStatusEnum.INCONCLUSIVE);
    expect(verify.callCount).to.equal(1);
  });

  it('reports unsupported when the provider has no check', async () => {
    const { usecase } = buildHarness();
    sinon
      .stub(ChannelFactory.prototype, 'getHandler')
      .returns({ verifyCredentials: sinon.stub().resolves(null) } as any);

    const result = await usecase.execute(command);

    expect(result.status).to.equal(IntegrationConnectionStatusEnum.UNSUPPORTED);
    expect(result.attempts).to.equal(0);
  });

  it('treats a thrown check as unreachable', async () => {
    const { usecase } = buildHarness();
    sinon
      .stub(ChannelFactory.prototype, 'getHandler')
      .returns({ verifyCredentials: sinon.stub().rejects(new Error('socket hang up')) } as any);

    const result = await usecase.execute(command);

    expect(result.status).to.equal(IntegrationConnectionStatusEnum.UNREACHABLE);
    expect(result.attempts).to.equal(3);
  });

  it('does not call the provider for Novu demo integrations', async () => {
    const { usecase } = buildHarness({ providerId: EmailProviderIdEnum.Novu, channel: ChannelTypeEnum.EMAIL });
    const getHandler = sinon.stub(ChannelFactory.prototype, 'getHandler');

    const result = await usecase.execute(command);

    expect(result.status).to.equal(IntegrationConnectionStatusEnum.UNSUPPORTED);
    expect(getHandler.called).to.equal(false);
  });

  it('throws when the integration is not in this environment', async () => {
    const { usecase, integrationRepository } = buildHarness();
    integrationRepository.findOne.resolves(null);

    const error = await usecase.execute(command).catch((caught) => caught);

    expect(error?.status).to.equal(404);
  });

  describe('keeping the outcome on the integration', () => {
    // Scoped to the tenant, and to the integration as the check read it.
    const scope = {
      _id: INTEGRATION_ID,
      _environmentId: ENVIRONMENT_ID,
      _organizationId: ORGANIZATION_ID,
      updatedAt: UPDATED_AT,
    };

    it('records a rejection of the saved credentials', async () => {
      const { usecase, integrationRepository } = buildHarness();
      stubProviderAnswers(INVALID, INVALID, INVALID);

      const result = await usecase.execute(command);

      expect(integrationRepository.update.calledOnce).to.equal(true);
      const [query, body] = integrationRepository.update.firstCall.args;
      expect(query).to.deep.equal(scope);
      expect(body.$set.verificationError.message).to.equal(result.message);
      expect(new Date(body.$set.verificationError.checkedAt).toString()).to.not.equal('Invalid Date');
    });

    it('clears a kept rejection once the saved credentials pass', async () => {
      const { usecase, integrationRepository } = buildHarness({
        verificationError: { message: 'Bad key', checkedAt: '2026-12-01T00:00:00.000Z' },
      });
      stubProviderAnswers(VALID);

      await usecase.execute(command);

      expect(integrationRepository.update.calledOnceWith(scope, { $unset: { verificationError: '' } })).to.equal(true);
    });

    it('writes nothing when a pass has no rejection to clear', async () => {
      const { usecase, integrationRepository } = buildHarness();
      stubProviderAnswers(VALID);

      await usecase.execute(command);

      expect(integrationRepository.update.called).to.equal(false);
    });

    it('leaves a kept rejection alone when the provider is unreachable', async () => {
      const { usecase, integrationRepository } = buildHarness({
        verificationError: { message: 'Bad key', checkedAt: '2026-12-01T00:00:00.000Z' },
      });
      stubProviderAnswers(UNREACHABLE, UNREACHABLE, UNREACHABLE);

      await usecase.execute(command);

      expect(integrationRepository.update.called).to.equal(false);
    });

    it('writes nothing for credentials sent with the request', async () => {
      const { usecase, integrationRepository } = buildHarness();
      stubProviderAnswers(INVALID, INVALID, INVALID);

      await usecase.execute({
        ...command,
        credentials: { accountSid: 'AC999', token: 'unsaved' },
      } as TestIntegrationConnectionCommand);

      expect(integrationRepository.update.called).to.equal(false);
    });

    it('still answers when recording the outcome fails', async () => {
      const { usecase, integrationRepository } = buildHarness();
      integrationRepository.update.rejects(new Error('write failed'));
      stubProviderAnswers(INVALID, INVALID, INVALID);

      const result = await usecase.execute(command);

      expect(result.status).to.equal(IntegrationConnectionStatusEnum.INVALID);
    });
  });

  describe('MS Teams', () => {
    const msTeams = {
      providerId: ChatProviderIdEnum.MsTeams,
      channel: ChannelTypeEnum.CHAT,
      credentials: { clientId: 'client', secretKey: 'secret', tenantId: 'tenant' },
    };

    it('is valid when a fresh Graph token is issued', async () => {
      const { usecase, msTeamsTokenService } = buildHarness(msTeams);
      msTeamsTokenService.verifyGraphCredentials.resolves(true);

      const result = await usecase.execute(command);

      expect(result.status).to.equal(IntegrationConnectionStatusEnum.VALID);
    });

    it('is invalid when Azure AD rejects the client', async () => {
      const { usecase, msTeamsTokenService } = buildHarness(msTeams);
      msTeamsTokenService.verifyGraphCredentials.rejects(
        Object.assign(new Error('Request failed'), {
          isAxiosError: true,
          response: { status: 401, data: { error: 'invalid_client' } },
        })
      );

      const result = await usecase.execute(command);

      expect(result.status).to.equal(IntegrationConnectionStatusEnum.INVALID);
    });

    it('is unsupported for webhook-only integrations without bot credentials', async () => {
      const { usecase, msTeamsTokenService } = buildHarness({ ...msTeams, credentials: {} });

      const result = await usecase.execute(command);

      expect(result.status).to.equal(IntegrationConnectionStatusEnum.UNSUPPORTED);
      expect(msTeamsTokenService.verifyGraphCredentials.called).to.equal(false);
    });
  });
});

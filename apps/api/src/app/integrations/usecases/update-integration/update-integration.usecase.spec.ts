import { ConflictException } from '@nestjs/common';
import { AnalyticsService, encryptCredentials, PinoLogger } from '@novu/application-generic';
import {
  ControlValuesEntity,
  ControlValuesRepository,
  EnvironmentRepository,
  IntegrationEntity,
  IntegrationRepository,
} from '@novu/dal';
import { ChannelTypeEnum, ControlValuesLevelEnum, EmailProviderIdEnum, ToolProviderIdEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { UpdateIntegrationCommand } from './update-integration.command';
import { UpdateIntegration } from './update-integration.usecase';

const ENVIRONMENT_ID = '507f1f77bcf86cd799439011';
const ORGANIZATION_ID = '507f1f77bcf86cd799439012';
const INTEGRATION_ID = '507f1f77bcf86cd799439013';
const OLD_IDENTIFIER = 'prod-alerts';
const NEW_IDENTIFIER = 'prod-alerts-v2';

const existingIntegration = {
  _id: INTEGRATION_ID,
  _environmentId: ENVIRONMENT_ID,
  _organizationId: ORGANIZATION_ID,
  identifier: OLD_IDENTIFIER,
  providerId: ToolProviderIdEnum.Webhook,
  channel: ChannelTypeEnum.TOOL,
  active: true,
  primary: false,
  priority: 0,
} as IntegrationEntity;

const integrationOverridesScope = {
  _environmentId: ENVIRONMENT_ID,
  _organizationId: ORGANIZATION_ID,
  level: ControlValuesLevelEnum.STEP_INTEGRATION_CONTROLS,
  providerId: ToolProviderIdEnum.Webhook,
};

describe('UpdateIntegration - step integration overrides', () => {
  let useCase: UpdateIntegration;
  let integrationRepository: sinon.SinonStubbedInstance<IntegrationRepository>;
  let controlValuesRepository: sinon.SinonStubbedInstance<ControlValuesRepository>;

  beforeEach(() => {
    integrationRepository = sinon.createStubInstance(IntegrationRepository);
    controlValuesRepository = sinon.createStubInstance(ControlValuesRepository);

    integrationRepository.findOne.callsFake(async (query) =>
      'identifier' in query ? null : ({ ...existingIntegration } as IntegrationEntity)
    );
    integrationRepository.withTransaction.callsFake(async (callback) => callback(null));
    integrationRepository.update.resolves({ matched: 1, modified: 1 });
    controlValuesRepository.find.resolves([{ _stepId: 'step-a' }, { _stepId: 'step-b' }] as ControlValuesEntity[]);
    controlValuesRepository.delete.resolves({ acknowledged: true, deletedCount: 0 });
    controlValuesRepository.update.resolves({ matched: 2, modified: 2 });

    useCase = new UpdateIntegration(
      integrationRepository as unknown as IntegrationRepository,
      sinon.createStubInstance(AnalyticsService) as unknown as AnalyticsService,
      sinon.createStubInstance(EnvironmentRepository) as unknown as EnvironmentRepository,
      { setContext: sinon.stub(), trace: sinon.stub() } as unknown as PinoLogger,
      controlValuesRepository as unknown as ControlValuesRepository,
      { record: sinon.stub().resolves() } as never
    );
  });

  function execute(fields: Partial<UpdateIntegrationCommand>) {
    return useCase.execute({
      userId: 'user-id',
      organizationId: ORGANIZATION_ID,
      integrationId: INTEGRATION_ID,
      ...fields,
    } as UpdateIntegrationCommand);
  }

  it('re-keys the integration\u2019s step overrides to the new identifier, scoped to its environment and organization', async () => {
    await execute({ identifier: NEW_IDENTIFIER });

    expect(controlValuesRepository.update.calledOnce).to.equal(true);
    expect(controlValuesRepository.update.firstCall.args.slice(0, 2)).to.deep.equal([
      { ...integrationOverridesScope, integrationIdentifier: OLD_IDENTIFIER },
      { $set: { integrationIdentifier: NEW_IDENTIFIER } },
    ]);
    expect(controlValuesRepository.update.calledAfter(integrationRepository.update)).to.equal(true);
  });

  it('drops overrides left under the new identifier on the same steps, so the renamed integration\u2019s win', async () => {
    await execute({ identifier: NEW_IDENTIFIER });

    expect(controlValuesRepository.find.firstCall.args[0]).to.deep.equal({
      ...integrationOverridesScope,
      integrationIdentifier: OLD_IDENTIFIER,
    });
    expect(controlValuesRepository.delete.calledOnce).to.equal(true);
    expect(controlValuesRepository.delete.firstCall.args[0]).to.deep.equal({
      ...integrationOverridesScope,
      integrationIdentifier: NEW_IDENTIFIER,
      _stepId: { $in: ['step-a', 'step-b'] },
    });
    expect(controlValuesRepository.delete.calledBefore(controlValuesRepository.update)).to.equal(true);
  });

  it('writes nothing to step overrides when the integration has none', async () => {
    controlValuesRepository.find.resolves([]);

    await execute({ identifier: NEW_IDENTIFIER });

    expect(controlValuesRepository.delete.called).to.equal(false);
    expect(controlValuesRepository.update.called).to.equal(false);
  });

  it('leaves step overrides alone when the identifier is unchanged', async () => {
    await execute({ name: 'Prod alerts', identifier: OLD_IDENTIFIER });
    await execute({ name: 'Prod alerts' });

    expect(controlValuesRepository.find.called).to.equal(false);
    expect(controlValuesRepository.delete.called).to.equal(false);
    expect(controlValuesRepository.update.called).to.equal(false);
  });

  it('leaves step overrides alone when the new identifier is already taken', async () => {
    integrationRepository.findOne.callsFake(async () => ({ ...existingIntegration }) as IntegrationEntity);

    const error = await execute({ identifier: NEW_IDENTIFIER }).catch((caught: unknown) => caught);

    expect(error).to.be.instanceOf(ConflictException);
    expect(controlValuesRepository.update.called).to.equal(false);
  });
});

describe('UpdateIntegration - kept verification error', () => {
  const verificationError = { message: 'The API key was rejected.', checkedAt: '2026-12-01T00:00:00.000Z' };
  let useCase: UpdateIntegration;
  let integrationRepository: sinon.SinonStubbedInstance<IntegrationRepository>;

  function setup(saved: Partial<IntegrationEntity>) {
    integrationRepository = sinon.createStubInstance(IntegrationRepository);
    integrationRepository.findOne.callsFake(async (query) =>
      'identifier' in query
        ? null
        : ({
            ...existingIntegration,
            providerId: EmailProviderIdEnum.SendGrid,
            channel: ChannelTypeEnum.EMAIL,
            credentials: encryptCredentials({ apiKey: 'old-key', from: 'hello@example.com', senderName: 'Hello' }),
            ...saved,
          } as IntegrationEntity)
    );
    integrationRepository.withTransaction.callsFake(async (callback) => callback(null));
    integrationRepository.update.resolves({ matched: 1, modified: 1 });

    useCase = new UpdateIntegration(
      integrationRepository as unknown as IntegrationRepository,
      sinon.createStubInstance(AnalyticsService) as unknown as AnalyticsService,
      sinon.createStubInstance(EnvironmentRepository) as unknown as EnvironmentRepository,
      { setContext: sinon.stub(), trace: sinon.stub() } as unknown as PinoLogger,
      sinon.createStubInstance(ControlValuesRepository) as unknown as ControlValuesRepository,
      { record: sinon.stub().resolves() } as never
    );
  }

  function save(fields: Partial<UpdateIntegrationCommand>) {
    return useCase.execute({
      userId: 'user-id',
      organizationId: ORGANIZATION_ID,
      integrationId: INTEGRATION_ID,
      ...fields,
    } as UpdateIntegrationCommand);
  }

  function updateBody() {
    return integrationRepository.update.firstCall.args[1] as Record<string, unknown>;
  }

  afterEach(() => sinon.restore());

  it('removes the error when the credentials change', async () => {
    setup({ verificationError });

    await save({ credentials: { apiKey: 'new-key', from: 'hello@example.com', senderName: 'Hello' } });

    expect(updateBody().$unset).to.deep.equal({ verificationError: '' });
  });

  it('removes the error on changed credentials even when this read saw none, as a check may have kept one since', async () => {
    setup({});

    await save({ credentials: { apiKey: 'new-key', from: 'hello@example.com', senderName: 'Hello' } });

    expect(updateBody().$unset).to.deep.equal({ verificationError: '' });
  });

  it('removes the error when a stored credential is left out, as the save drops it', async () => {
    setup({ verificationError });

    await save({ credentials: { apiKey: 'old-key', from: 'hello@example.com' } });

    expect(updateBody().$unset).to.deep.equal({ verificationError: '' });
  });

  it('keeps the error when the same credentials are saved again', async () => {
    setup({ verificationError });

    await save({ credentials: { apiKey: 'old-key', from: 'hello@example.com', senderName: 'Hello' } });

    expect(updateBody()).to.not.have.property('$unset');
  });

  it('keeps the error when only other settings change', async () => {
    setup({ verificationError });

    await save({ name: 'SendGrid EU' });

    expect(updateBody()).to.not.have.property('$unset');
  });
});

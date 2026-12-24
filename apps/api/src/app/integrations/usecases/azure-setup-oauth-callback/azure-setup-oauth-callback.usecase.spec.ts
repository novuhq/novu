import { NotFoundException } from '@nestjs/common';
import axios from 'axios';
import { expect } from 'chai';
import sinon from 'sinon';
import { NovuTokens } from '../../../shared/services/novu-tokens.service';
import { AzureSetupState, signAzureSetupState } from '../generate-azure-setup-oauth-url/azure-setup-oauth-state';
import { AzureSetupOauthCallbackCommand } from './azure-setup-oauth-callback.command';
import { AzureSetupOauthCallback } from './azure-setup-oauth-callback.usecase';

const STATE: AzureSetupState = {
  environmentId: '6a6600c7762b9e152a1f6728',
  organizationId: '6a6600c715029ec38931ec00',
  integrationId: '6a6600c8e1f4a2b3c4d5e6f7',
  userId: '6a6600c9a1b2c3d4e5f60718',
};

describe('AzureSetupOauthCallback', () => {
  const novuTokens = new NovuTokens();

  beforeEach(() => {
    sinon.stub(process, 'env').value({
      ...process.env,
      NOVU_AZURE_CLIENT_ID: 'novu-azure-client',
      NOVU_AZURE_CLIENT_SECRET: 'novu-azure-secret',
    });
  });

  afterEach(() => {
    sinon.restore();
  });

  it('creates nothing in Azure when the integration was deleted during consent', async () => {
    const integrationRepository = { findOne: sinon.stub().resolves(null), update: sinon.stub() };
    const azure = sinon.stub(axios, 'post').rejects(new Error('no Azure call expected'));
    const logger = { setContext: sinon.stub(), info: sinon.stub(), warn: sinon.stub(), error: sinon.stub() };
    const usecase = new AzureSetupOauthCallback(
      integrationRepository as never,
      novuTokens,
      {} as never,
      logger as never,
      {} as never
    );

    const error = await usecase
      .execute(
        AzureSetupOauthCallbackCommand.create({ state: signAzureSetupState(novuTokens, STATE), code: 'consent-code' })
      )
      .then(
        () => null,
        (err: unknown) => err
      );

    expect(error).to.be.instanceOf(NotFoundException);
    expect(azure.called).to.equal(false);
    expect(integrationRepository.update.called).to.equal(false);
  });
});

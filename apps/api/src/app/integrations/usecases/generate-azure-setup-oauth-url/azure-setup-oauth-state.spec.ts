import { BadRequestException } from '@nestjs/common';
import { expect } from 'chai';
import sinon from 'sinon';
import { NovuTokens } from '../../../shared/services/novu-tokens.service';
import { AzureSetupState, signAzureSetupState, verifyAzureSetupState } from './azure-setup-oauth-state';

const STATE: AzureSetupState = {
  environmentId: '6a6600c7762b9e152a1f6728',
  organizationId: '6a6600c715029ec38931ec00',
  integrationId: '6a6600c8e1f4a2b3c4d5e6f7',
  userId: '6a6600c9a1b2c3d4e5f60718',
};

describe('Azure setup OAuth state', () => {
  const novuTokens = new NovuTokens();

  afterEach(() => {
    sinon.restore();
  });

  it('accepts a state for its 15 minutes and rejects it after', () => {
    const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    const state = signAzureSetupState(novuTokens, STATE);

    clock.tick(14 * 60 * 1000);
    expect(verifyAzureSetupState(novuTokens, state)).to.deep.equal(STATE);

    clock.tick(60 * 1000 + 61 * 1000);
    expect(() => verifyAzureSetupState(novuTokens, state)).to.throw(
      BadRequestException,
      'Invalid or expired Azure setup OAuth state'
    );
  });
});

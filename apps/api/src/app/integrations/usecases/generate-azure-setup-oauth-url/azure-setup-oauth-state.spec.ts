import { createHmac } from 'node:crypto';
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

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

describe('Azure setup OAuth state', () => {
  const originalJwtSecret = process.env.JWT_SECRET;
  const originalSigningKeys = process.env.NOVU_TOKEN_SIGNING_KEYS;
  let novuTokens: NovuTokens;

  beforeEach(() => {
    delete process.env.NOVU_TOKEN_SIGNING_KEYS;
    process.env.JWT_SECRET = 'azure-setup-oauth-state-spec-secret';
    novuTokens = new NovuTokens();
  });

  afterEach(() => {
    sinon.restore();
    restoreEnv('JWT_SECRET', originalJwtSecret);
    restoreEnv('NOVU_TOKEN_SIGNING_KEYS', originalSigningKeys);
  });

  it('reads back what was signed', () => {
    expect(verifyAzureSetupState(novuTokens, signAzureSetupState(novuTokens, STATE))).to.deep.equal(STATE);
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

  it('rejects another kind of Novu token, such as a subscriber login token', () => {
    const { token } = novuTokens.sign('subscriberLogin', {
      iss: STATE.environmentId,
      aud: 'novu',
      sub: 'subscriber-abc',
      scope: [],
      jti: 'jti',
    });

    expect(() => verifyAzureSetupState(novuTokens, token)).to.throw(BadRequestException);
  });

  it('rejects the API-key HMAC state minted before this release', () => {
    const payload = JSON.stringify({ ...STATE, timestamp: Date.now() });
    const signature = createHmac('sha256', 'environment-api-key').update(payload).digest('hex');
    const legacy = Buffer.from(`${payload}.${signature}`).toString('base64url');

    expect(() => verifyAzureSetupState(novuTokens, legacy)).to.throw(BadRequestException);
  });
});

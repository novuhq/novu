import { BadRequestException } from '@nestjs/common';
import { ChatProviderIdEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { NovuTokens } from '../../../shared/services/novu-tokens.service';
import {
  type LegacyChatOauthState,
  signLegacyChatOauthState,
  verifyLegacyChatOauthState,
} from './legacy-chat-oauth-state';

const STATE: LegacyChatOauthState = {
  environmentId: '6a6600c7762b9e152a1f6728',
  subscriberId: 'victim-subscriber',
  providerId: ChatProviderIdEnum.Slack,
  integrationIdentifier: 'victim-slack',
  subscriberVerified: true,
};

describe('legacy chat OAuth state', () => {
  const novuTokens = new NovuTokens();

  afterEach(() => {
    sinon.restore();
  });

  it('reads back what was signed', () => {
    expect(verifyLegacyChatOauthState(novuTokens, signLegacyChatOauthState(novuTokens, STATE))).to.deep.equal(STATE);
  });

  it('tells the user to restart once the 15 minutes are over', () => {
    const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    const state = signLegacyChatOauthState(novuTokens, STATE);
    clock.tick(15 * 60 * 1000 + 61 * 1000);

    expect(() => verifyLegacyChatOauthState(novuTokens, state)).to.throw(BadRequestException, 'expired');
  });

  it('rejects a payload edited after signing', () => {
    const [header, , signature] = signLegacyChatOauthState(novuTokens, STATE).split('.');
    const edited = Buffer.from(JSON.stringify({ ...STATE, iss: STATE.environmentId, subscriberId: 'other' })).toString(
      'base64url'
    );

    expect(() => verifyLegacyChatOauthState(novuTokens, `${header}.${edited}.${signature}`)).to.throw(
      BadRequestException,
      'Invalid OAuth state'
    );
  });

  it('rejects the state of another OAuth flow', () => {
    const { token } = novuTokens.sign(
      'chatOAuthState',
      {
        iss: STATE.environmentId,
        organizationId: 'org',
        integrationIdentifier: 'victim-slack',
        providerId: ChatProviderIdEnum.Slack,
        subscriberId: STATE.subscriberId,
      },
      60
    );

    expect(() => verifyLegacyChatOauthState(novuTokens, token)).to.throw(BadRequestException, 'Invalid OAuth state');
  });
});

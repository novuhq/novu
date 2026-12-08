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

  it('tells the user to restart once the 15 minutes are over', () => {
    const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    const state = signLegacyChatOauthState(novuTokens, STATE);
    clock.tick(15 * 60 * 1000 + 61 * 1000);

    expect(() => verifyLegacyChatOauthState(novuTokens, state)).to.throw(BadRequestException, 'expired');
  });
});

import { BadRequestException } from '@nestjs/common';
import { ChatProviderIdEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { NovuTokens } from '../../../shared/services/novu-tokens.service';
import { ChatOAuthState, signChatOAuthState, verifyChatOAuthState } from './chat-oauth-state';

const STATE: ChatOAuthState = {
  environmentId: '6a6600c7762b9e152a1f6728',
  organizationId: '6a6600c715029ec38931ec00',
  integrationIdentifier: 'slack-integration',
  providerId: ChatProviderIdEnum.Slack,
  subscriberId: 'subscriber-abc',
};

describe('chat OAuth state', () => {
  const novuTokens = new NovuTokens();

  afterEach(() => {
    sinon.restore();
  });

  it('accepts a state for its 5 minutes and rejects it after', () => {
    const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    const state = signChatOAuthState(novuTokens, STATE);

    clock.tick(4 * 60 * 1000);
    expect(verifyChatOAuthState(novuTokens, state)).to.deep.equal(STATE);

    clock.tick(60 * 1000 + 61 * 1000);
    expect(() => verifyChatOAuthState(novuTokens, state)).to.throw(BadRequestException);
  });

  it('rejects a signed state that names no chat provider', () => {
    const state = signChatOAuthState(novuTokens, { ...STATE, providerId: 'not-a-provider' as ChatProviderIdEnum });

    expect(() => verifyChatOAuthState(novuTokens, state)).to.throw(BadRequestException);
  });
});

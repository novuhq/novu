import { createHmac } from 'node:crypto';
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
  contextKeys: ['tenant:acme'],
  mode: 'connect',
  connectionMode: 'subscriber',
  autoLinkUser: true,
  canManageSharedConnections: false,
};

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

describe('chat OAuth state', () => {
  const originalJwtSecret = process.env.JWT_SECRET;
  const originalSigningKeys = process.env.NOVU_TOKEN_SIGNING_KEYS;
  let novuTokens: NovuTokens;

  beforeEach(() => {
    delete process.env.NOVU_TOKEN_SIGNING_KEYS;
    process.env.JWT_SECRET = 'chat-oauth-state-spec-secret';
    novuTokens = new NovuTokens();
  });

  afterEach(() => {
    sinon.restore();
    restoreEnv('JWT_SECRET', originalJwtSecret);
    restoreEnv('NOVU_TOKEN_SIGNING_KEYS', originalSigningKeys);
  });

  it('reads back what was signed', () => {
    expect(verifyChatOAuthState(novuTokens, signChatOAuthState(novuTokens, STATE))).to.deep.equal(STATE);
  });

  it('rejects a state past its 5 minutes', () => {
    const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    const state = signChatOAuthState(novuTokens, STATE);
    clock.tick(5 * 60 * 1000 + 61 * 1000);

    expect(() => verifyChatOAuthState(novuTokens, state)).to.throw(BadRequestException);
  });

  it('rejects a state with an edited payload', () => {
    const [header, , signature] = signChatOAuthState(novuTokens, STATE).split('.');
    const payload = Buffer.from(JSON.stringify({ ...STATE, iss: 'other-environment' })).toString('base64url');

    expect(() => verifyChatOAuthState(novuTokens, `${header}.${payload}.${signature}`)).to.throw(BadRequestException);
  });

  it('rejects another kind of Novu token, such as a subscriber login token', () => {
    const { token } = novuTokens.sign('subscriberLogin', {
      iss: STATE.environmentId,
      aud: 'novu',
      sub: 'subscriber-abc',
      scope: [],
      jti: 'jti',
    });

    expect(() => verifyChatOAuthState(novuTokens, token)).to.throw(BadRequestException);
  });

  it('rejects a state signed by another Novu deployment', () => {
    process.env.JWT_SECRET = 'another-deployment-secret';
    const foreign = signChatOAuthState(new NovuTokens(), STATE);

    expect(() => verifyChatOAuthState(novuTokens, foreign)).to.throw(BadRequestException);
  });

  it('rejects the API-key HMAC state minted before this release', () => {
    const payload = JSON.stringify({ ...STATE, timestamp: Date.now() });
    const signature = createHmac('sha256', 'environment-api-key').update(payload).digest('hex');
    const legacy = Buffer.from(`${payload}.${signature}`).toString('base64url');

    expect(() => verifyChatOAuthState(novuTokens, legacy)).to.throw(BadRequestException);
  });

  it('rejects a signed state that names no chat provider', () => {
    const state = signChatOAuthState(novuTokens, { ...STATE, providerId: 'not-a-provider' as ChatProviderIdEnum });

    expect(() => verifyChatOAuthState(novuTokens, state)).to.throw(BadRequestException);
  });
});

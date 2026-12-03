import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { expect } from 'chai';
import sinon from 'sinon';

import { NovuTokens } from '../../../../shared/services/novu-tokens.service';
import {
  type McpOAuthCallbackContext,
  type McpOAuthStateRef,
  mergeCallbackContextIntoOAuthState,
  signMcpOAuthState,
  verifyMcpOAuthState,
} from './mcp-oauth-state';

/** Campfire (and similar AS) reject authorize requests when `state` exceeds this. */
const CAMPFIRE_STATE_MAX_LEN = 512;

const REF: McpOAuthStateRef = {
  environmentId: '6a71c90b7575be3f63781b60',
  connectionId: '6a72fb6e0ce8c4ecc82015ba',
  nonce: randomBytes(32).toString('base64url'),
  trustToolsOnConnect: true,
};

describe('MCP OAuth state', () => {
  const novuTokens = new NovuTokens();

  afterEach(() => {
    sinon.restore();
  });

  it('reads back what was signed', () => {
    expect(verifyMcpOAuthState(novuTokens, signMcpOAuthState(novuTokens, REF))).to.deep.equal(REF);
  });

  it('rejects a state past its 5 minutes', () => {
    const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    const state = signMcpOAuthState(novuTokens, REF);
    clock.tick(5 * 60 * 1000 + 61 * 1000);

    expect(() => verifyMcpOAuthState(novuTokens, state)).to.throw(BadRequestException, 'expired');
  });

  it('rejects the state of another OAuth flow', () => {
    const { token } = novuTokens.sign(
      'mcpProviderRedirect',
      {
        iss: REF.environmentId,
        organizationId: 'org',
        connectionId: REF.connectionId,
        agentId: 'agent',
        agentMcpServerId: 'ams',
        subscriberId: 'sub',
        mcpId: 'campfire',
        externalVaultId: 'vlt',
      },
      60
    );

    expect(() => verifyMcpOAuthState(novuTokens, token)).to.throw(BadRequestException, 'Invalid OAuth state');
  });

  it("stays under Campfire's 512-char state cap with the longest claims a state can carry", () => {
    const original = process.env.NOVU_TOKEN_SIGNING_KEYS;
    process.env.NOVU_TOKEN_SIGNING_KEYS = Buffer.from(
      generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    ).toString('base64');
    try {
      const configuredTokens = new NovuTokens();

      for (const tokens of [novuTokens, configuredTokens]) {
        const state = signMcpOAuthState(tokens, REF);

        expect(encodeURIComponent(state).length).to.be.at.most(CAMPFIRE_STATE_MAX_LEN);
      }
    } finally {
      if (original === undefined) {
        delete process.env.NOVU_TOKEN_SIGNING_KEYS;
      } else {
        process.env.NOVU_TOKEN_SIGNING_KEYS = original;
      }
    }
  });
});

describe('mergeCallbackContextIntoOAuthState', () => {
  it('spreads persisted callback fields and overlays the owner and trust flag', () => {
    const callbackContext: McpOAuthCallbackContext = {
      agentId: 'agent',
      agentMcpServerId: 'enablement',
      subscriberId: 'sub',
      mcpId: 'campfire',
      scope: 'subscriber',
      conversationId: 'conv',
      toolUseId: 'tool',
      platform: 'slack',
    };

    expect(
      mergeCallbackContextIntoOAuthState(callbackContext, {
        environmentId: 'env',
        organizationId: 'org',
        trustToolsOnConnect: true,
      })
    ).to.deep.equal({
      ...callbackContext,
      environmentId: 'env',
      organizationId: 'org',
      scope: 'subscriber',
      trustToolsOnConnect: true,
    });
  });
});

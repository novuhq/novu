import { createHmac } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { expect } from 'chai';
import sinon from 'sinon';

import { NovuTokens } from '../../../shared/services/novu-tokens.service';
import { CompleteProviderManagedRedirect } from '../connections/ensure-provider-managed-vault/complete-provider-managed-redirect.usecase';
import {
  type ProviderManagedRedirectState,
  signProviderManagedRedirectState,
} from '../connections/ensure-provider-managed-vault/provider-managed-redirect-state';
import { AgentsMcpOAuthController } from './agents-mcp-oauth.controller';

describe('AgentsMcpOAuthController connect redirect', () => {
  function makeController() {
    const mcpOAuthCallbackUsecase = {};
    const completeProviderManagedRedirect = {};
    const mcpConnectRedirect = {
      resolve: sinon.stub(),
    };
    const controller = new AgentsMcpOAuthController(
      mcpOAuthCallbackUsecase as any,
      completeProviderManagedRedirect as any,
      mcpConnectRedirect as any
    );

    return { controller, mcpConnectRedirect };
  }

  it('302-redirects to the stored authorize URL', async () => {
    const { controller, mcpConnectRedirect } = makeController();
    mcpConnectRedirect.resolve.resolves('https://provider.example/oauth/authorize?state=abc');

    const res = {
      redirect: sinon.stub(),
      status: sinon.stub().returnsThis(),
      setHeader: sinon.stub().returnsThis(),
      send: sinon.stub(),
    };

    await controller.getConnectRedirect(res as any, 'short-token');

    expect(mcpConnectRedirect.resolve.calledOnceWithExactly('short-token')).to.equal(true);
    expect(
      res.redirect.calledOnceWithExactly(HttpStatus.FOUND, 'https://provider.example/oauth/authorize?state=abc')
    ).to.equal(true);
    expect(res.send.called).to.equal(false);
  });

  it('renders an expired link page when the token is missing', async () => {
    const { controller, mcpConnectRedirect } = makeController();
    mcpConnectRedirect.resolve.resolves(null);

    const res = {
      redirect: sinon.stub(),
      status: sinon.stub().returnsThis(),
      setHeader: sinon.stub().returnsThis(),
      send: sinon.stub(),
    };

    await controller.getConnectRedirect(res as any, 'expired-token');

    expect(res.redirect.called).to.equal(false);
    expect(res.status.calledOnceWithExactly(HttpStatus.OK)).to.equal(true);
    expect(res.send.calledOnce).to.equal(true);
    expect(String(res.send.firstCall.args[0])).to.include('This link has expired');
  });
});

describe('AgentsMcpOAuthController provider-managed redirect', () => {
  const novuTokens = new NovuTokens();
  const STATE: ProviderManagedRedirectState = {
    connectionId: 'conn_1',
    agentId: 'agent_1',
    agentMcpServerId: 'ams_1',
    subscriberId: 'sub_1',
    environmentId: 'env_1',
    organizationId: 'org_1',
    mcpId: 'slack',
    externalVaultId: 'vlt_1',
  };
  const EXPIRED_PAGE_TEXT = 'This setup link is no longer valid. Send a new message to your agent';

  afterEach(() => sinon.restore());

  async function openLink(state: string, connection: unknown = { _id: 'conn_1' }) {
    const mcpConnectionRepository = { findOne: sinon.stub().resolves(connection), update: sinon.stub() };
    const logger = { setContext: sinon.stub(), warn: sinon.stub(), info: sinon.stub() };
    const usecase = new CompleteProviderManagedRedirect(
      mcpConnectionRepository as any,
      { findOne: sinon.stub().resolves({ _id: 'env_1' }) } as any,
      novuTokens,
      {} as any,
      {} as any,
      logger as any
    );
    const controller = new AgentsMcpOAuthController({} as any, usecase, {} as any);
    const res = {
      redirect: sinon.stub(),
      status: sinon.stub().returnsThis(),
      setHeader: sinon.stub().returnsThis(),
      send: sinon.stub(),
    };

    await controller.getProviderManagedRedirect(res as any, state);

    expect(res.redirect.called).to.equal(false);

    return String(res.send.firstCall.args[0]);
  }

  it('shows the expired page for a link older than 24 hours', async () => {
    const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    const state = signProviderManagedRedirectState(novuTokens, STATE);
    clock.tick(24 * 60 * 60 * 1000 + 61 * 1000);

    expect(await openLink(state)).to.include(EXPIRED_PAGE_TEXT);
  });

  it('shows the expired page for a link signed in the format used before NovuTokens', async () => {
    const payload = JSON.stringify({ ...STATE, timestamp: Date.now() });
    const signature = createHmac('sha256', 'environment-api-key').update(payload).digest('hex');
    const legacy = Buffer.from(`${payload}.${signature}`).toString('base64url');

    expect(await openLink(legacy)).to.include(EXPIRED_PAGE_TEXT);
  });

  it('says the connection is gone when the link is valid but its row no longer exists', async () => {
    const page = await openLink(signProviderManagedRedirectState(novuTokens, STATE), null);

    expect(page).to.include('The connection or environment for this link no longer exists');
    expect(page).to.not.include(EXPIRED_PAGE_TEXT);
  });
});

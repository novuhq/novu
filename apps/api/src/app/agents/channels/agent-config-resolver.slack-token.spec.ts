import { ChatProviderIdEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { AgentConfigResolver } from './agent-config-resolver.service';

const connection = (workspaceId: string | undefined, accessToken: string) => ({
  identifier: `conn-${workspaceId ?? 'legacy'}`,
  workspace: workspaceId ? { id: workspaceId } : {},
  auth: { accessToken },
});

describe('AgentConfigResolver Slack token lookup', () => {
  let findOne: sinon.SinonStub;
  let find: sinon.SinonStub;
  let getConnectionToken: sinon.SinonStub;
  let resolver: AgentConfigResolver;

  beforeEach(() => {
    findOne = sinon.stub().resolves(null);
    find = sinon.stub().resolves([]);
    getConnectionToken = sinon.stub().callsFake(async (c: { auth: { accessToken: string } }) => c.auth.accessToken);
    const agent = { _id: 'agent-1', active: true, _environmentId: 'env-1', _organizationId: 'org-1' };
    const integration = { _id: 'integration-1', identifier: 'slack-1', providerId: ChatProviderIdEnum.Slack };
    const logger = { setContext: sinon.stub(), warn: sinon.stub(), info: sinon.stub() };

    resolver = new AgentConfigResolver(
      { findByIdForWebhook: sinon.stub().resolves(agent) } as never,
      { findOne: sinon.stub().resolves({ _id: 'link-1' }) } as never,
      { findOne: sinon.stub().resolves({ ...integration, credentials: {} }) } as never,
      { findOne, find } as never,
      { findById: sinon.stub().resolves({ _id: 'org-1' }) } as never,
      { getConnectionToken } as never,
      logger as never
    );
  });

  const lookup = (workspaceId?: string) => resolver.resolveSlackBotToken('env-1', 'org-1', 'slack-1', workspaceId);

  it("returns the token of the event's own workspace", async () => {
    findOne.resolves(connection('T_OWN', 'xoxb-own'));

    expect(await lookup('T_OWN')).to.equal('xoxb-own');
    expect(findOne.firstCall.args[0]).to.include({ 'workspace.id': 'T_OWN', _environmentId: 'env-1' });
  });

  // An older connection of the workspace, such as another organization's, can hold a token Slack has since revoked.
  it("takes the workspace's newest connection", async () => {
    findOne.resolves(connection('T_OWN', 'xoxb-newest'));

    await lookup('T_OWN');

    expect(findOne.firstCall.args[2]).to.deep.equal({ query: { sort: { updatedAt: -1, _id: -1 } } });
  });

  it("never uses another workspace's token", async () => {
    find.resolves([connection('T_OTHER', 'xoxb-other')]);

    expect(await lookup('T_MISSING')).to.equal(undefined);
  });

  it('falls back to a legacy connection without a workspace id', async () => {
    find.resolves([connection('T_OTHER', 'xoxb-other'), connection(undefined, 'xoxb-legacy')]);

    expect(await lookup('T_MISSING')).to.equal('xoxb-legacy');
  });

  it('returns the first token when no workspace is given', async () => {
    find.resolves([connection('T_OTHER', 'xoxb-other')]);

    expect(await lookup()).to.equal('xoxb-other');
    expect(findOne.called).to.equal(false);
  });

  // Any connection of the integration can come first, and one with a revoked refresh token would fail every webhook.
  it('resolves the agent config without refreshing a connection token', async () => {
    find.resolves([connection('T_OLD', 'xoxe.xoxb-expired')]);
    getConnectionToken.rejects(new Error('Slack token refresh failed: invalid_refresh_token.'));

    const config = await resolver.resolve('agent-1', 'slack-1');

    expect(config.connectionAccessToken).to.equal('xoxe.xoxb-expired');
    expect(getConnectionToken.called).to.equal(false);
  });
});

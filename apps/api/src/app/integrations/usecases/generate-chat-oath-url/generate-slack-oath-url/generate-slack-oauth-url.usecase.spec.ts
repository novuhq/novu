import { SLACK_AGENT_OAUTH_SCOPES } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { GenerateSlackOauthUrlCommand } from './generate-slack-oauth-url.command';
import { GenerateSlackOauthUrl } from './generate-slack-oauth-url.usecase';

describe('GenerateSlackOauthUrl bot scopes', () => {
  const integration = { _id: 'int-1', _environmentId: 'env-1', _organizationId: 'org-1' };

  function scopesFor(links: Array<{ platformEvents?: { forward: string[] } }>, scope?: string[]) {
    const usecase = new GenerateSlackOauthUrl(
      {} as never,
      {} as never,
      {} as never,
      { find: sinon.stub().resolves(links) } as never,
      {} as never,
      { setContext: sinon.stub() } as never
    );

    return usecase['resolveBotScopes']({ integration, scope } as unknown as GenerateSlackOauthUrlCommand);
  }

  it('keeps the default scopes for an integration no agent uses', async () => {
    expect(await scopesFor([])).to.equal(undefined);
  });

  it('asks for the agent scopes', async () => {
    expect(await scopesFor([{}])).to.deep.equal([...SLACK_AGENT_OAUTH_SCOPES]);
  });

  it('adds the scopes a forwarded event needs', async () => {
    const scopes = await scopesFor([{ platformEvents: { forward: ['link_shared'] } }, {}]);

    expect(scopes).to.include.members([...SLACK_AGENT_OAUTH_SCOPES, 'links:read', 'links:write']);
    expect(scopes).to.have.length(SLACK_AGENT_OAUTH_SCOPES.length + 2);
  });

  it('honors an explicit scope list', async () => {
    expect(await scopesFor([{ platformEvents: { forward: ['link_shared'] } }], ['chat:write'])).to.deep.equal([
      'chat:write',
    ]);
  });
});

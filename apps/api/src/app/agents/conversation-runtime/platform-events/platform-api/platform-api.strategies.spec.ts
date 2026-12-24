import { expect } from 'chai';
import { isBlockedSlackMethod, platformApiStrategyFor, resolvePlatformApiUrl } from './platform-api.strategies';

describe('platform API strategies', () => {
  describe('Slack outcomeOf', () => {
    const { outcomeOf } = platformApiStrategyFor('slack')!;

    it('reads the ok flag, error and warning codes', () => {
      expect(outcomeOf({ ok: false, error: 'cannot_unfurl_url' })).to.deep.equal({
        ok: false,
        error: 'cannot_unfurl_url',
      });
      expect(outcomeOf({ ok: true, warning: 'missing_charset,superfluous_charset' })).to.deep.equal({
        ok: true,
        warning: 'missing_charset,superfluous_charset',
      });
    });

    it('keeps anything that is not a short code out of the log', () => {
      expect(outcomeOf({ ok: false, error: 'Hello <@U1>, see https://x.io' })).to.deep.equal({ ok: false });
      expect(outcomeOf('plain text')).to.deep.equal({});
      expect(outcomeOf([{ ok: true }])).to.deep.equal({});
    });
  });

  describe('resolvePlatformApiUrl', () => {
    const slack = {
      baseUrl: () => 'https://slack.com/api/',
      pathPattern: platformApiStrategyFor('slack')!.pathPattern,
    };

    it('builds the URL from one Slack method name', () => {
      expect(resolvePlatformApiUrl(slack, '/chat.unfurl')?.toString()).to.equal('https://slack.com/api/chat.unfurl');
      expect(resolvePlatformApiUrl(slack, '/conversations.info', { channel: 'C1' })?.toString()).to.equal(
        'https://slack.com/api/conversations.info?channel=C1'
      );
      expect(
        resolvePlatformApiUrl({ ...slack, baseUrl: () => 'http://router.box/api' }, '/chat.unfurl')?.toString()
      ).to.equal('http://router.box/api/chat.unfurl');
    });

    it('refuses anything that is not a method name', () => {
      for (const path of [
        '//evil.com/x',
        '/../oauth.v2.access',
        'https://evil.com',
        '/a\\b',
        '/chat',
        '/chat.unfurl/x',
        '/chat.unfurl?x=1',
        '/@evil.com',
      ]) {
        expect(resolvePlatformApiUrl(slack, path), path).to.equal(null);
      }
    });
  });

  describe('Slack', () => {
    it('blocks calls that would break the install', () => {
      expect(isBlockedSlackMethod('apps.uninstall')).to.equal(true);
      expect(isBlockedSlackMethod('auth.revoke')).to.equal(true);
      expect(isBlockedSlackMethod('oauth.v2.access')).to.equal(true);
      expect(isBlockedSlackMethod('admin.users.list')).to.equal(true);
      expect(isBlockedSlackMethod('chat.unfurl')).to.equal(false);
      expect(platformApiStrategyFor('slack')?.blockedReason('POST', '/apps.manifest.update')).to.be.a('string');
      expect(platformApiStrategyFor('slack')?.blockedReason('POST', '/chat.unfurl')).to.equal(null);
    });

    it('authorizes with the workspace bot token', async () => {
      const strategy = platformApiStrategyFor('slack');
      const headers = await strategy?.authorize(
        { environmentId: 'e', organizationId: 'o', integrationIdentifier: 'slack', workspaceId: 'T1' },
        async (target) => (target.workspaceId === 'T1' ? 'xoxb-1' : undefined)
      );

      expect(headers).to.deep.equal({ Authorization: 'Bearer xoxb-1' });
    });

    it('has no strategy for platforms that are not supported yet', () => {
      expect(platformApiStrategyFor('teams')).to.equal(undefined);
    });
  });
});

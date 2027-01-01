import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { communityUrl, openDashboard, openMail, searchMail, trigger } from '../../support/box';
import { runToken } from '../../support/environment';

test.describe('API', () => {
  test(
    'trigger with an API key',
    { session: 'dashboard', tags: ['full', 'pr-smoke', 'community'] },
    async ({ app, browser, agent }) => {
      await openDashboard(app, browser);
      await agent.act('Open API Keys under Developer in the sidebar. Leave the secret masked.');
      await agent.waitFor(
        'Development shows an Application Identifier and a masked Secret Key. Ignore the known context endpoint error toast.'
      );
      const name = `ta-${runToken()}`;
      await trigger(browser, { name: 'all-channels-workflow', payload: { name, skipPush: true }, auth: 'key' });
      const wrong = await trigger(browser, {
        name: 'all-channels-workflow',
        payload: { name: `${name}-x` },
        auth: 'invalid',
      });
      const subject = `Bridge email ${name}`;
      await openMail(app, browser, subject);
      const result = await searchMail(browser, subject);
      expect(wrong.status).toBe(401);
      expect(result.count).toBe(1);
      expect(result.messages[0].subject).toBe(subject);
      const recipient = app.baseUrl === communityUrl ? 'agent@example.com' : 'agent@novu.co';
      expect(result.messages[0].recipients).toEqual([recipient]);
      await agent.assert('Mailpit shows exactly one result with subject {subject}, addressed to {recipient}.', {
        params: { subject, recipient },
      });
    }
  );
});

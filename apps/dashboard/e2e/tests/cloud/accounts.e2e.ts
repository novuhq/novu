import { test } from '@e2e-dev/web';
import { credentials, secrets } from 'e2e';
import { signIn, signUp } from '../../support/auth';

test.describe('Cloud accounts', () => {
  test('Signup and onboarding — fresh account', { tags: ['onboarding'] }, async ({ app, agent }) => {
    await app.open('/auth/sign-up');
    const { username } = await signUp(agent, 'onboarding');
    await agent.act(
      'Create an organization if prompted. On /onboarding/usecase choose Inbox and configure the demo. Click Send notification.'
    );
    await agent.waitFor('The new notification appears in the demo inbox.');
    await agent.act('Finish the remaining onboarding screens.');
    await agent.waitFor('The authenticated dashboard home and its main navigation are visible.');
    await app.screenshot('dashboard-after-onboarding');
    await agent.act(
      'In account settings verify this account is {username} before deleting it. Never delete a different account.',
      { params: { username } }
    );
    await agent.assert('The temporary account has been deleted and the sign-in or sign-up screen is visible.');
  });

  test('Login as existing staging user', async ({ app, agent }) => {
    await app.open();
    await signIn(agent, 'production');
    await agent.assert('The authenticated dashboard home is visible.');
    await app.screenshot('authenticated-dashboard');
  });

  test('Public Dashboard Smoke Test', { tags: ['production-regressions'] }, async ({ app, agent }) => {
    const { username, password } = credentials.user('regression');
    await app.open();
    await agent.act('Log in with {username} and {password}. Enter {code} if email verification is requested.', {
      params: { username, password, code: secrets.get('regressionCode') },
    });
    await app.open();
    await agent.waitFor('The Novu Cloud dashboard home loads with visible content.');
    await app.screenshot('landing-page');
    await agent.act('Click the primary navigation action, such as Get started. Do not submit a form or change data.');
    await agent.assert('An auth gate, redirect or next screen appeared.');
  });
});

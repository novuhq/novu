import { test } from '@e2e-dev/web';
import { credentials, expect, secrets } from 'e2e';
import { signIn } from '../../support/auth';
import { boxUrl, slackChannel } from '../../support/environment';

test.setup('Setup: sign in', { sessions: ['dashboard'] }, async ({ app, agent, screen, session }) => {
  await app.open(boxUrl());
  await signIn(agent, 'box');
  await agent.assert(
    'The Novu dashboard sidebar shows Workflows, Activity Feed and Subscribers, not an auth or organization creation page.'
  );
  await expect(screen.getByText('Create workflow')).toBeVisible();
  await session.save('dashboard');
});

test.setup('Setup: Slack sign-in', { sessions: ['slack'] }, async ({ app, agent, session }) => {
  const { username, password } = credentials.user('slack');
  await app.open('https://novu.slack.com/');
  await agent.act(
    'Sign in with {username} and {password}, not Google. Enter {code} if prompted. Stop when accepted. Ignore the Launching Novu page and external app dialogs.',
    {
      params: { username, password, code: secrets.get('slackCode') },
    }
  );
  await app.open(slackChannel());
  await agent.assert('The Slack web app shows the #novu-box channel.');
  await session.save('slack');
});

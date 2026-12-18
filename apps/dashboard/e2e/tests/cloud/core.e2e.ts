import { test } from '@e2e-dev/web';
import { signUp } from '../../support/auth';
import { runToken } from '../../support/environment';

test.setup(
  'Sign up with email and skip onboarding',
  { sessions: ['core'], tags: ['core-regression'] },
  async ({ app, agent, session }) => {
    await app.open('/auth/sign-up');
    await signUp(agent, 'core');
    await agent.act('Create a new organization for this test account. Stop at onboarding.');
    await agent.waitFor('Onboarding is visible after signup.');
    await agent.act('Skip onboarding.');
    await agent.assert('The main dashboard is visible.');
    await app.screenshot('dashboard-after-skip');
    await session.save('core');
  }
);

test.describe('Core Regression', { session: 'core', serial: true, tags: ['core-regression'] }, () => {
  test('Workflow — create in-app, trigger, verify activity, cleanup', async ({ app, agent }) => {
    const name = `ta-smoke-inapp-${runToken()}`;
    await app.open();
    await agent.act('Open Workflows from the sidebar and create a blank workflow named {name}.', { params: { name } });
    try {
      await agent.act('Add an In-App step, open its editor and save subject {name} and body Hello {name}.', {
        params: { name },
      });
      await agent.act(
        'Go back to the canvas and trigger the workflow from the test panel without changing the default subscriber.'
      );
      await agent.waitFor('The trigger succeeded without errors.');
      await agent.act('Stay in the editor and open the Inbox bell in the top navigation.');
      await agent.assert('A new notification with subject {name} is visible.', { params: { name } });
    } finally {
      await agent.act('Return to Workflows and delete only the workflow named {name}.', { params: { name } });
    }
  });

  test('Workflow — add email, push, and chat steps', async ({ app, agent }) => {
    const name = `ta-smoke-channels-${runToken()}`;
    await app.open();
    await agent.act('Open Workflows and create a blank workflow named {name}.', { params: { name } });
    try {
      await agent.act('Add an Email step and open its editor.');
      await agent.waitFor('The Email editor shows subject and body fields.');
      await agent.act('Type Hello {{subscriber.firstName}} into Subject. Return to the canvas to autosave.');
      await agent.act('Add a Push step, open its editor and return to the canvas to autosave.');
      await agent.act('Dismiss recommendations, add Chat (not In-App), open its editor and return to the canvas.');
      await agent.assert('Email, Push and Chat all appear on the canvas.');
    } finally {
      await agent.act('Return to Workflows and delete only the workflow named {name}.', { params: { name } });
    }
  });

  test('Delete Organization from Settings', async ({ app, agent }) => {
    await app.open('/settings/organization');
    await agent.waitFor('Delete organization is visible in the Settings danger zone.');
    await agent.act('Expand the organization deletion confirmation. Do not confirm deletion.');
    await agent.waitFor('There is an organization name input and Delete is disabled while it is empty.');
    await agent.act('Type the exact organization name in the confirmation input. Do not press Enter or click Delete.');
    await agent.assert('Delete is enabled. The confirmation is still open.');
  });
});

import { test } from '@e2e-dev/web';
import { signUp } from '../../support/auth';

test.describe('Account', () => {
  test('sign up, onboard, delete', { tags: ['full-account'], skip: true }, async ({ app, agent }) => {
    await app.open('/auth/sign-up');
    const { username, name } = await signUp(agent, 'signup');
    await agent.waitFor('Verification has ended and organization creation or onboarding is visible.');
    const organization = `ta ${name}`;
    await agent.act(
      'Create {organization}, complete onboarding and skip optional invitations and providers. Send a demo notification if offered and watch the preview.',
      { params: { organization } }
    );
    await agent.waitFor(
      'Any demo notification appeared in the preview. The sidebar shows Workflows, Activity Feed and Subscribers and the switcher shows {organization}.',
      { params: { organization } }
    );
    await app.open('/settings/organization');
    await agent.act('Delete only the newly created organization {organization}. Confirm with that exact name.', {
      params: { organization },
    });
    await agent.waitFor('Organization settings closed and {organization} is no longer available.', {
      params: { organization },
    });
    await app.open('/settings/account');
    await agent.act(
      'Use account settings or the user menu to delete only the new account {username}. Confirm deletion.',
      { params: { username } }
    );
    await agent.waitFor('The sign-in or sign-up page is shown.');
    await agent.act('Attempt sign-in with {username}.', { params: { username } });
    await agent.assert('The account does not exist or registration is offered.');
  });
});

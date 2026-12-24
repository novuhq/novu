import { test } from '@e2e-dev/web';
import { signIn } from '../../support/auth';
import { required } from '../../support/environment';

test.describe('Enterprise onboarding', () => {
  test('Log in, select organization, and trigger Onboarding Demo Workflow', async ({ app, agent }) => {
    const organization = required('E2E_EE_ORGANIZATION');
    await app.open();
    await signIn(agent, 'admin');
    await agent.act('Select {organization} from the organization switcher.', { params: { organization } });
    await agent.act('Open Workflows, select Onboarding Demo Workflow and trigger a test run.');
    await agent.waitFor('The trigger completed successfully.');
    await agent.act('Open Activity Feed.');
    await agent.assert('The Onboarding Demo Workflow run just triggered is listed.');
    await app.screenshot('onboarding-demo-activity');
  });
});

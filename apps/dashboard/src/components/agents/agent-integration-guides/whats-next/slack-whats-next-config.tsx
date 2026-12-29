import { CONNECT_BUTTONS } from '@/utils/connect-button-setup';
import { SetupButton } from '../../setup-guide-primitives';
import { connectButtonSteps } from './connect-button-steps';
import type { ChannelWhatsNextConfig, WhatsNextConfigContext } from './whats-next-types';

const SLACK_APPS_BASE_URL = 'https://api.slack.com/apps';

function buildManageSlackAppUrl(applicationId: string | undefined): string {
  return applicationId ? `${SLACK_APPS_BASE_URL}/${applicationId}/distribute` : SLACK_APPS_BASE_URL;
}

export function buildSlackWhatsNextConfig(ctx: WhatsNextConfigContext): ChannelWhatsNextConfig {
  const applicationId = (ctx.credentials?.applicationId as string | undefined) ?? '';
  const manageSlackAppUrl = buildManageSlackAppUrl(applicationId);

  return {
    recapSteps: [
      {
        title: 'Create Slack App',
        description: 'You created a Slack app from the pre-filled manifest and connected it to this integration.',
      },
      {
        title: 'Add the app credentials to the integration',
        description: 'The App ID, Client ID, Client Secret and Signing Secret were saved to this integration.',
      },
      {
        title: 'Install the app to your workspace',
        description: 'The Slack app was installed to your workspace so the agent can listen for messages.',
      },
      {
        title: 'Send your first message',
        description: 'You verified the connection by sending the agent its first message in Slack.',
      },
    ],
    devSteps: [
      {
        sectionLabel: 'FOR YOUR USERS',
        title: 'Enable Slack Public Distribution',
        description:
          'Your app only works in your own workspace by default. External users are blocked until you enable this.',
        rightContent: <SetupButton href={manageSlackAppUrl}>Enable Slack App</SetupButton>,
      },
      ...connectButtonSteps(ctx, {
        button: CONNECT_BUTTONS.slack,
        connectLabel: `Install ${ctx.agent.name} \u2197`,
        buttonDescription: 'connects an agent to a Slack workspace',
        promptSource: 'agent-channel-whats-next-slack',
      }),
    ],
  };
}

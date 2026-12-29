import { CONNECT_BUTTONS } from '@/utils/connect-button-setup';
import { SetupButton } from '../../setup-guide-primitives';
import { connectButtonSteps } from './connect-button-steps';
import { MsTeamsDistribution } from './msteams-distribution';
import type { ChannelWhatsNextConfig, WhatsNextConfigContext } from './whats-next-types';

const TEAMS_ADMIN_CENTER_URL = 'https://admin.teams.microsoft.com/';

export function buildMsTeamsWhatsNextConfig(ctx: WhatsNextConfigContext): ChannelWhatsNextConfig {
  const { agent, credentials } = ctx;
  const azureAppId = typeof credentials?.clientId === 'string' ? credentials.clientId : undefined;

  return {
    recapSteps: [
      {
        title: 'Register the Azure app and bot',
        description:
          'You created an App Registration and Azure Bot, and enabled the Microsoft Teams channel so the agent can listen for messages.',
      },
      {
        title: 'Add the app credentials to the integration',
        description: 'The Microsoft App ID, Client Secret and Directory (tenant) ID were saved to this integration.',
      },
      {
        title: 'Upload the Teams app to your workspace',
        description: 'The Teams app package was uploaded so the bot is available in your workspace.',
      },
      {
        title: 'Connect and send your first message',
        description: 'You granted admin consent and verified the connection by messaging the agent in Teams.',
      },
    ],
    devSteps: [
      {
        sectionLabel: 'DISTRIBUTE YOUR BOT',
        title: 'Make the bot available to your users',
        description:
          "Your bot is connected in your own Microsoft 365 org. To reach more people across your org or your customers' orgs, make the same app available in each tenant. It's the same package and the same steps everywhere.",
        rightContent: <SetupButton href={TEAMS_ADMIN_CENTER_URL}>Open Teams Admin Center</SetupButton>,
        fullWidthContent: <MsTeamsDistribution appId={azureAppId} agentName={agent.name} />,
      },
      ...connectButtonSteps(ctx, {
        button: CONNECT_BUTTONS.msTeams,
        connectLabel: `Install ${agent.name} \u2197`,
        buttonDescription: 'connects an agent to a user\u2019s Microsoft Teams',
        promptSource: 'agent-channel-whats-next-msteams',
      }),
    ],
  };
}

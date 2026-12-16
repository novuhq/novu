import { CONNECT_BUTTONS } from '@/utils/connect-button-setup';
import { connectButtonSteps } from './connect-button-steps';
import type { ChannelWhatsNextConfig, WhatsNextConfigContext } from './whats-next-types';

export function buildTelegramWhatsNextConfig(ctx: WhatsNextConfigContext): ChannelWhatsNextConfig {
  return {
    recapSteps: [
      {
        title: 'Create a bot with BotFather',
        description: 'You created a Telegram bot with BotFather and copied its HTTP API token.',
      },
      {
        title: 'Save the bot token to the integration',
        description: 'The bot token was saved to this integration and Novu registered the webhook with Telegram.',
      },
      {
        title: 'Send a test message',
        description:
          'You verified the connection by linking a chat and confirming the agent can reach you on Telegram.',
      },
    ],
    devSteps: connectButtonSteps(ctx, {
      button: CONNECT_BUTTONS.telegram,
      connectLabel: 'Connect Telegram \u2197',
      buttonDescription: 'links a subscriber to your Telegram bot',
      promptSource: 'agent-channel-whats-next-telegram',
      sectionLabel: 'FOR YOUR USERS',
    }),
  };
}

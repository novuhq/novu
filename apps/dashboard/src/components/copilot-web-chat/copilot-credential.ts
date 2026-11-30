import { ChannelTypeEnum, ENDPOINT_TYPES, type IIntegration } from '@novu/shared';
import { isPhoneBasedChatProvider } from '@/components/subscribers/credentials/build-credential-groups';
import { getAddableEndpointTypes } from '@/components/subscribers/credentials/chat-endpoint-types';
import { normalizeToolName } from './copilot-web-chat-utils';

type CredentialChannel = ChannelTypeEnum.PUSH | ChannelTypeEnum.CHAT;

/** What `request_subscriber_credential` asks the user to enter, from the arguments the Copilot chose. */
export type CopilotCredentialRequest = {
  subscriberId: string;
  channel: CredentialChannel;
  /** The provider the user named, which the form starts on; the user can pick another. */
  providerId?: string;
};

/** Whether an approval is the Copilot asking for a credential, which the dashboard saves before approving. */
export function isCredentialRequest(toolName: string): boolean {
  return normalizeToolName(toolName) === 'request_subscriber_credential';
}

/** The request in `input`, or nothing when the Copilot's arguments don't name a subscriber and a channel. */
export function readCredentialRequest(input: Record<string, unknown> = {}): CopilotCredentialRequest | undefined {
  const { subscriberId, channel, providerId } = input;
  if (typeof subscriberId !== 'string' || !subscriberId) return undefined;
  if (channel !== ChannelTypeEnum.PUSH && channel !== ChannelTypeEnum.CHAT) return undefined;

  return { subscriberId, channel, ...(typeof providerId === 'string' && providerId ? { providerId } : {}) };
}

/**
 * The integrations the value can go to: the channel's active ones in the environment. For chat, only those that take
 * a webhook, as the Credentials tab offers them; Slack and Teams channels or users need their OAuth connection there.
 */
export function getCredentialIntegrations(
  integrations: IIntegration[] | undefined,
  environmentId: string | undefined,
  channel: CredentialChannel
): IIntegration[] {
  return (integrations ?? []).filter(
    (integration) =>
      integration._environmentId === environmentId &&
      integration.active &&
      !integration.deleted &&
      integration.channel === channel &&
      (channel === ChannelTypeEnum.PUSH || takesChatWebhook(integration.providerId))
  );
}

function takesChatWebhook(providerId: string): boolean {
  return (
    !isPhoneBasedChatProvider(providerId) &&
    getAddableEndpointTypes(providerId, false).some((option) => option.type === ENDPOINT_TYPES.WEBHOOK)
  );
}

/** The integration the form starts on: one of the provider the Copilot named, the primary one first. */
export function pickInitialIntegration(options: IIntegration[], providerId?: string): IIntegration | undefined {
  const ofProvider = options.filter((integration) => integration.providerId === providerId);
  const candidates = ofProvider.length > 0 ? ofProvider : options;

  return candidates.find((integration) => integration.primary) ?? candidates[0];
}

/** The form's words for a push token or a chat webhook URL. */
export function getCredentialCopy(channel: CredentialChannel, providerName?: string) {
  return channel === ChannelTypeEnum.PUSH
    ? {
        label: 'Push token',
        placeholder: `Paste ${providerName ?? 'push'} token`,
        save: 'Save token',
        invalid: 'Enter the push token.',
      }
    : {
        label: 'Webhook URL',
        placeholder: 'https://…',
        save: 'Save webhook',
        invalid: 'Enter a webhook URL that starts with https://.',
      };
}

/** Whether what the user typed can be saved: any token, or an http(s) webhook URL. */
export function isValidCredentialValue(channel: CredentialChannel, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (channel === ChannelTypeEnum.PUSH) return true;

  try {
    const { protocol } = new URL(trimmed);

    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

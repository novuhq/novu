/**
 * @vitest-environment jsdom
 */
import { ChatProviderIdEnum } from '@novu/shared';
import { isValidElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import type { AgentIntegrationLink, AgentResponse } from '@/api/agents';
import type { InboxAuth } from '@/utils/subscriber-token-setup';
import { resolveChannelWhatsNextConfig } from './whats-next-config';

const PROVIDERS = [ChatProviderIdEnum.Slack, ChatProviderIdEnum.MsTeams, ChatProviderIdEnum.Telegram] as const;

function copyableText(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(copyableText);
  if (!isValidElement<Record<string, unknown>>(node)) return [];

  const { props } = node;
  const own = [props.code, props.prompt].filter((value): value is string => typeof value === 'string');
  const nested = Object.values(props).flatMap((value) => copyableText(value as ReactNode));

  return [...own, ...nested];
}

function guideText(providerId: string, auth: InboxAuth, agentName = 'Support Bot'): string {
  const config = resolveChannelWhatsNextConfig({
    agent: { name: agentName } as AgentResponse,
    integrationLink: { integration: { identifier: 'acme-chat', providerId } } as AgentIntegrationLink,
    applicationIdentifier: 'app_1',
    auth,
  });
  if (!config) throw new Error(`No guide for ${providerId}`);

  const texts = config.devSteps.flatMap((step) =>
    [step.headerSlot, step.fullWidthContent, step.rightContent].flatMap(copyableText)
  );
  if (!texts.some((text) => text.includes('<NovuProvider')))
    throw new Error(`No Connect button snippet for ${providerId}`);

  return texts.join('\n');
}

describe('Agent "What\'s next" Connect button guides', () => {
  it.each(PROVIDERS)('%s: sign the user in with a subscriber token where tokens are on', (providerId) => {
    const text = guideText(providerId, 'token');

    expect(text).toContain('tokenEndpoint="/api/novu-token"');
    expect(text).toContain('subscribers.tokens.create');
    expect(text).not.toMatch(/subscriberId=["{]/);
    expect(text).not.toContain('subscriberHash');
  });

  it.each(PROVIDERS)('%s: compute a subscriber hash on the server where the environment checks HMAC', (providerId) => {
    const text = guideText(providerId, 'hash');

    expect(text).toContain('subscriberHash={subscriberHash}');
    expect(text).not.toContain('tokenEndpoint');
  });

  it.each(PROVIDERS)(
    '%s: pass the signed-in user as subscriberId where the environment checks nothing',
    (providerId) => {
      const text = guideText(providerId, 'none');

      expect(text).toContain('subscriberId={subscriberId}');
      expect(text).toContain("const subscriberId = 'YOUR_SUBSCRIBER_ID';");
      expect(text).not.toContain('subscriberHash');
      expect(text).not.toContain('tokenEndpoint');
    }
  );

  it('tie Slack’s per-integration connection to the user the token route signs', () => {
    const text = guideText(ChatProviderIdEnum.Slack, 'token');

    expect(text).toContain('connectionIdentifier={`chconn-slack-acme-chat-${subscriberId}`}');
    expect(text).toMatch(
      /subscriberId: the same user id your \/api\/novu-token route passes to novu\.subscribers\.tokens\.create/
    );
  });

  it('keep an agent name with quotes and braces valid JSX', () => {
    const text = guideText(ChatProviderIdEnum.MsTeams, 'token', 'Bob\'s "Helper" {v2}');

    expect(text).toContain('connectLabel={"Install Bob\'s \\"Helper\\" {v2} ↗"}');
  });

  it('keep each provider’s own setup notes', () => {
    expect(guideText(ChatProviderIdEnum.MsTeams, 'token')).toContain('autoLinkUser');
    expect(guideText(ChatProviderIdEnum.Slack, 'token')).toContain(
      'https://docs.novu.co/platform/integrations/chat/slack'
    );
    expect(guideText(ChatProviderIdEnum.MsTeams, 'token')).toContain(
      'https://docs.novu.co/platform/integrations/chat/ms-teams'
    );
    expect(guideText(ChatProviderIdEnum.Telegram, 'token')).toContain(
      'https://docs.novu.co/platform/integrations/chat/telegram'
    );
    expect(guideText(ChatProviderIdEnum.Telegram, 'token')).not.toContain('connectionIdentifier');
  });
});

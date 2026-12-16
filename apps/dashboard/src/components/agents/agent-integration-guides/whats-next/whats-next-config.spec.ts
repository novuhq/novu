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

/** Every code sample and AI prompt a guide shows, as the developer would copy them. */
function copyableText(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(copyableText);
  if (!isValidElement<Record<string, unknown>>(node)) return [];

  const { props } = node;
  const own = [props.code, props.prompt].filter((value): value is string => typeof value === 'string');
  const nested = Object.values(props).flatMap((value) => copyableText(value as ReactNode));

  return [...own, ...nested];
}

function guideText(providerId: string, auth: InboxAuth): string {
  const config = resolveChannelWhatsNextConfig({
    agent: { name: 'Support Bot' } as AgentResponse,
    integrationLink: { integration: { identifier: 'acme-chat', providerId } } as AgentIntegrationLink,
    applicationIdentifier: 'app_1',
    auth,
  });
  if (!config) throw new Error(`No guide for ${providerId}`);

  return config.devSteps
    .flatMap((step) => [step.headerSlot, step.fullWidthContent, step.rightContent].flatMap(copyableText))
    .join('\n');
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

  it('keep each provider’s own setup notes', () => {
    expect(guideText(ChatProviderIdEnum.MsTeams, 'token')).toContain('autoLinkUser');
    for (const providerId of PROVIDERS) {
      expect(guideText(providerId, 'token')).toContain('https://docs.novu.co/platform/integrations/chat/');
    }
  });
});

/**
 * @vitest-environment jsdom
 */
import { ChatProviderIdEnum } from '@novu/shared';
import { isValidElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import type { AgentIntegrationLink, AgentResponse } from '@/api/agents';
import { ACCOUNT_SWITCH_NOTE, type InboxAuth } from '@/utils/subscriber-token-setup';
import { resolveChannelWhatsNextConfig } from './whats-next-config';

const PROVIDERS = [ChatProviderIdEnum.Slack, ChatProviderIdEnum.MsTeams, ChatProviderIdEnum.Telegram] as const;

type Guide = { snippet: string; prompt: string };

/** The Connect button snippet and the AI prompt, as the developer copies them. */
function copyable(node: ReactNode, found: { code: string[]; prompt: string[] }): void {
  if (Array.isArray(node)) {
    for (const child of node) copyable(child, found);

    return;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return;

  const { props } = node;
  if (typeof props.code === 'string') found.code.push(props.code);
  if (typeof props.prompt === 'string') found.prompt.push(props.prompt);
  for (const value of Object.values(props)) copyable(value as ReactNode, found);
}

function guide(providerId: string, auth: InboxAuth, agentName = 'Support Bot'): Guide {
  const config = resolveChannelWhatsNextConfig({
    agent: { name: agentName } as AgentResponse,
    integrationLink: { integration: { identifier: 'acme-chat', providerId } } as AgentIntegrationLink,
    applicationIdentifier: 'app_1',
    auth,
  });
  if (!config) throw new Error(`No guide for ${providerId}`);

  const found = { code: [] as string[], prompt: [] as string[] };
  for (const step of config.devSteps) copyable([step.headerSlot, step.fullWidthContent, step.rightContent], found);
  const snippets = found.code.filter((code) => code.includes('<NovuProvider'));
  if (snippets.length !== 1 || found.prompt.length !== 1) {
    throw new Error(
      `${providerId}: expected one snippet and one prompt, got ${snippets.length} and ${found.prompt.length}`
    );
  }

  return { snippet: snippets[0], prompt: found.prompt[0] };
}

describe('Agent "What\'s next" Connect button guides', () => {
  it.each(PROVIDERS)('%s: sign the user in with a subscriber token where tokens are on', (providerId) => {
    const { snippet, prompt } = guide(providerId, 'token');

    expect(snippet).toContain('tokenEndpoint="/api/novu-token"');
    expect(prompt).toContain('tokenEndpoint="/api/novu-token"');
    for (const text of [snippet, prompt]) {
      expect(text).toContain('subscribers.tokens.create');
      expect(text).not.toMatch(/subscriberId=["{]/);
      expect(text).not.toContain('subscriberHash');
    }
  });

  it.each(PROVIDERS)('%s: tell the Connect button when the app switches users without a reload', (providerId) => {
    const { snippet, prompt } = guide(providerId, 'token');

    expect(snippet).toContain(ACCOUNT_SWITCH_NOTE);
    expect(prompt).toContain(ACCOUNT_SWITCH_NOTE);
    for (const auth of ['hash', 'none'] as const) {
      const other = guide(providerId, auth);
      expect(other.snippet).not.toContain(ACCOUNT_SWITCH_NOTE);
      expect(other.prompt).not.toContain(ACCOUNT_SWITCH_NOTE);
    }
  });

  it.each(PROVIDERS)('%s: compute a subscriber hash on the server where the environment checks HMAC', (providerId) => {
    const { snippet, prompt } = guide(providerId, 'hash');

    expect(snippet).toContain('subscriberHash={subscriberHash}');
    expect(prompt).toContain('subscriberHash');
    for (const text of [snippet, prompt]) expect(text).not.toContain('tokenEndpoint');
  });

  it.each(PROVIDERS)(
    '%s: pass the signed-in user as subscriberId where the environment checks nothing',
    (providerId) => {
      const { snippet, prompt } = guide(providerId, 'none');

      expect(snippet).toContain('subscriberId={subscriberId}');
      expect(snippet).toContain("const subscriberId = 'YOUR_SUBSCRIBER_ID';");
      expect(prompt).toContain('Pass it as subscriberId.');
      for (const text of [snippet, prompt]) {
        expect(text).not.toContain('subscriberHash');
        expect(text).not.toContain('tokenEndpoint');
      }
    }
  );

  it('tie Slack’s per-integration connection to the user the token route signs', () => {
    const { snippet, prompt } = guide(ChatProviderIdEnum.Slack, 'token');

    expect(snippet).toContain('connectionIdentifier={`chconn-slack-acme-chat-${subscriberId}`}');
    expect(prompt).toContain('`chconn-slack-acme-chat-${subscriberId}`');
    for (const text of [snippet, prompt]) {
      expect(text).toMatch(/the same user id your \/api\/novu-token route passes to novu\.subscribers\.tokens\.create/);
    }
  });

  it('keep an agent name with quotes and braces valid JSX', () => {
    const { snippet } = guide(ChatProviderIdEnum.MsTeams, 'token', 'Bob\'s "Helper" {v2}');

    expect(snippet).toContain('connectLabel={"Install Bob\'s \\"Helper\\" {v2} ↗"}');
  });

  it('keep each provider’s own setup notes', () => {
    expect(guide(ChatProviderIdEnum.MsTeams, 'token').prompt).toContain('autoLinkUser');
    expect(guide(ChatProviderIdEnum.Slack, 'token').prompt).toContain(
      'https://docs.novu.co/platform/integrations/chat/slack'
    );
    expect(guide(ChatProviderIdEnum.MsTeams, 'token').prompt).toContain(
      'https://docs.novu.co/platform/integrations/chat/ms-teams'
    );
    expect(guide(ChatProviderIdEnum.Telegram, 'token').prompt).toContain(
      'https://docs.novu.co/platform/integrations/chat/telegram'
    );
    const telegram = guide(ChatProviderIdEnum.Telegram, 'token');
    for (const text of [telegram.snippet, telegram.prompt]) expect(text).not.toContain('connectionIdentifier');
  });
});

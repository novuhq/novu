import { describe, expect, it } from 'vitest';
import {
  agentPlatformEventScopes,
  isAgentPlatformEventForwarded,
  isAgentPlatformMessageForwarded,
  validateAgentPlatformEventsForward,
} from './agent-platform-events';

describe('agent platform events', () => {
  it('forwards listed types and everything under the wildcard', () => {
    expect(isAgentPlatformEventForwarded('slack', ['link_shared'], 'link_shared')).toBe(true);
    expect(isAgentPlatformEventForwarded('slack', ['link_shared'], 'team_join')).toBe(false);
    expect(isAgentPlatformEventForwarded('slack', ['*'], 'team_join')).toBe(true);
    expect(isAgentPlatformEventForwarded('slack', undefined, 'link_shared')).toBe(false);
  });

  it('never forwards events Novu handles, even under the wildcard', () => {
    expect(isAgentPlatformEventForwarded('slack', ['*'], 'message')).toBe(false);
    expect(isAgentPlatformEventForwarded('slack', ['app_mention'], 'app_mention')).toBe(false);
  });

  it('validates an allowlist', () => {
    expect(validateAgentPlatformEventsForward('slack', ['link_shared', 'team_join'])).toEqual([]);
    expect(validateAgentPlatformEventsForward('slack', ['*', 'link_shared'])).toHaveLength(1);
    expect(validateAgentPlatformEventsForward('slack', ['message'])[0]).toContain('"message.channels"');
    expect(validateAgentPlatformEventsForward('slack', ['has space'])[0]).toContain('not a valid event type');
    expect(
      validateAgentPlatformEventsForward(
        'slack',
        Array.from({ length: 51 }, (_, i) => `e${i}`)
      )
    ).toHaveLength(1);
  });

  it('forwards channel messages only when their subscription is listed by name', () => {
    expect(isAgentPlatformMessageForwarded('slack', ['message.channels'], 'channel')).toBe(true);
    expect(isAgentPlatformMessageForwarded('slack', ['message.channels'], 'group')).toBe(false);
    expect(isAgentPlatformMessageForwarded('slack', ['message.groups'], 'group')).toBe(true);
    expect(isAgentPlatformMessageForwarded('slack', ['*'], 'channel')).toBe(false);
    expect(isAgentPlatformMessageForwarded('slack', ['*', 'message.channels'], 'channel')).toBe(true);
    expect(isAgentPlatformMessageForwarded('slack', ['message.channels'], 'im')).toBe(false);
    expect(isAgentPlatformMessageForwarded('slack', undefined, 'channel')).toBe(false);
    expect(isAgentPlatformMessageForwarded('teams', ['message.channels'], 'channel')).toBe(false);
  });

  it('accepts message subscriptions next to the wildcard, and refuses the ones onMessage already gets', () => {
    expect(validateAgentPlatformEventsForward('slack', ['message.channels', 'message.groups'])).toEqual([]);
    expect(validateAgentPlatformEventsForward('slack', ['*', 'message.channels'])).toEqual([]);
    expect(validateAgentPlatformEventsForward('slack', ['message.im'])[0]).toContain('handled by Novu');
    expect(validateAgentPlatformEventsForward('slack', ['message.mpim'])[0]).toContain('handled by Novu');
  });

  it('asks for the scopes Slack needs to send and answer a forwarded event', () => {
    expect(agentPlatformEventScopes('slack', ['link_shared', 'team_join'])).toEqual(['links:read', 'links:write']);
    expect(agentPlatformEventScopes('slack', ['slash_command', 'shortcut'])).toEqual(['commands']);
    expect(agentPlatformEventScopes('slack', ['*'])).toEqual([]);
    expect(agentPlatformEventScopes('slack', ['constructor'])).toEqual([]);
    expect(agentPlatformEventScopes('msteams', ['link_shared'])).toEqual([]);
  });
});

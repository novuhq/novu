import { describe, expect, it } from 'vitest';
import {
  agentPlatformEventScopes,
  isAgentPlatformEventForwarded,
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
    expect(validateAgentPlatformEventsForward('slack', ['message'])[0]).toContain('handled by Novu');
    expect(validateAgentPlatformEventsForward('slack', ['has space'])[0]).toContain('not a valid event type');
    expect(
      validateAgentPlatformEventsForward(
        'slack',
        Array.from({ length: 51 }, (_, i) => `e${i}`)
      )
    ).toHaveLength(1);
  });

  it('asks for the scopes Slack needs to send and answer a forwarded event', () => {
    expect(agentPlatformEventScopes('slack', ['link_shared', 'team_join'])).toEqual(['links:read', 'links:write']);
    expect(agentPlatformEventScopes('slack', ['slash_command', 'shortcut'])).toEqual(['commands']);
    expect(agentPlatformEventScopes('slack', ['*'])).toEqual([]);
    expect(agentPlatformEventScopes('slack', ['constructor'])).toEqual([]);
    expect(agentPlatformEventScopes('msteams', ['link_shared'])).toEqual([]);
  });
});

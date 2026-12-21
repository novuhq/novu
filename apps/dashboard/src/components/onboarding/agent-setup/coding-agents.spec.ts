import { describe, expect, it } from 'vitest';
import { AGENT_SETUP_PROMPT, AGENT_SETUP_URL, CODING_AGENTS, getCodingAgent } from './coding-agents';

describe('coding agents', () => {
  it('lists the agents in the order of the picker, Grok Build first', () => {
    expect(CODING_AGENTS.map((agent) => agent.label)).toEqual([
      'Grok Build',
      'Claude Code',
      'Codex',
      'GitHub Copilot',
      'Zed',
      'OpenCode',
      'Replit',
    ]);
  });

  it('puts the whole prompt in every link, so the agent gets the same text as Copy prompt', () => {
    for (const agent of CODING_AGENTS) {
      if (!agent.buildPromptLink) continue;

      const link = agent.buildPromptLink(AGENT_SETUP_PROMPT);
      const decoded = decodeURIComponent(decodeURIComponent(link));

      expect(decoded, agent.label).toContain(AGENT_SETUP_PROMPT);
    }
  });

  it('keeps Grok Build links under the 10,000 character limit', () => {
    const link = getCodingAgent('grok-build').buildPromptLink?.(AGENT_SETUP_PROMPT) ?? '';

    expect(link.length).toBeLessThan(10000);
  });

  it('gives no link for agents that document none', () => {
    expect(getCodingAgent('opencode').buildPromptLink).toBeUndefined();
    expect(getCodingAgent('replit').buildPromptLink).toBeUndefined();
  });

  it('falls back to the first agent for an unknown or missing id', () => {
    expect(getCodingAgent('nope').id).toBe('grok-build');
    expect(getCodingAgent(null).id).toBe('grok-build');
  });

  it('points the prompt at agent-setup.md', () => {
    expect(AGENT_SETUP_PROMPT).toContain(AGENT_SETUP_URL);
  });
});

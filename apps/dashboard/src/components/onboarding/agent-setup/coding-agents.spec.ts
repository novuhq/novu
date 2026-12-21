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

  it('gives every agent a link or a place to paste the prompt, never both and never neither', () => {
    for (const agent of CODING_AGENTS) {
      expect(Boolean(agent.buildPromptLink) !== Boolean(agent.pasteHint), agent.label).toBe(true);
    }
  });

  it('copies the prompt for the agents whose link needs the path of the project', () => {
    const copied = CODING_AGENTS.filter((agent) => agent.pasteHint).map((agent) => agent.id);

    expect(copied).toEqual(['claude-code', 'opencode', 'replit']);
  });

  it('falls back to the first agent for an unknown or missing id', () => {
    expect(getCodingAgent('nope').id).toBe('grok-build');
    expect(getCodingAgent(null).id).toBe('grok-build');
  });

  it('points the prompt at agent-setup.md', () => {
    expect(AGENT_SETUP_PROMPT).toContain(AGENT_SETUP_URL);
  });
});

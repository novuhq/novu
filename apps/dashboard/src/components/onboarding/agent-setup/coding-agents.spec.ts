/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import {
  AGENT_SETUP_PROMPT,
  AGENT_SETUP_URL,
  buildAgentSetupPrompt,
  CODING_AGENTS,
  getCodingAgent,
} from './coding-agents';

describe('coding agents', () => {
  it('lists the agents in the order of the picker, Grok Build first', () => {
    expect(CODING_AGENTS.map((agent) => agent.label)).toEqual([
      'Grok Build',
      'Claude Code',
      'Codex',
      'GitHub Copilot',
      'Zed',
    ]);
  });

  it('puts the whole prompt in every link, so the agent gets the same text as Copy prompt', () => {
    for (const agent of CODING_AGENTS) {
      const link = agent.buildPromptLink(AGENT_SETUP_PROMPT);
      const decoded = decodeURIComponent(decodeURIComponent(link));

      expect(decoded, agent.label).toContain(AGENT_SETUP_PROMPT);
    }
  });

  it('keeps Grok Build links under the 10,000 character limit', () => {
    const link = getCodingAgent('grok-build').buildPromptLink(AGENT_SETUP_PROMPT);

    expect(link.length).toBeLessThan(10000);
  });

  it('opens Claude Code in the desktop app first, then in the CLI', () => {
    const agent = getCodingAgent('claude-code');

    expect(agent.buildPromptLink(AGENT_SETUP_PROMPT).startsWith('claude://code/new?q=')).toBe(true);
    expect(agent.buildFallbackLink?.(AGENT_SETUP_PROMPT).startsWith('claude-cli://open?q=')).toBe(true);
    // The CLI link takes a prompt of 5,000 characters at most.
    expect(AGENT_SETUP_PROMPT.length).toBeLessThan(5000);
  });

  it('opens GitHub Copilot in VS Code first, then in the GitHub Copilot app, without the redirect page', () => {
    const agent = getCodingAgent('github-copilot');

    expect(agent.buildPromptLink(AGENT_SETUP_PROMPT).startsWith('vscode://agents/new?prompt=')).toBe(true);
    expect(agent.buildFallbackLink?.(AGENT_SETUP_PROMPT).startsWith('ghapp://session/new?prompt=')).toBe(true);
  });

  it('falls back to the first agent when the remembered one is no longer in the picker', () => {
    expect(getCodingAgent('opencode').id).toBe('grok-build');
    expect(getCodingAgent('replit').id).toBe('grok-build');
  });

  it('falls back to the first agent for an unknown or missing id', () => {
    expect(getCodingAgent('nope').id).toBe('grok-build');
    expect(getCodingAgent(null).id).toBe('grok-build');
  });

  it('points the prompt at agent-setup.md on novu.co when no website is set in the environment', () => {
    expect(AGENT_SETUP_URL).toBe('https://novu.co/agent-setup.md');
    expect(AGENT_SETUP_PROMPT).toContain(`Fetch ${AGENT_SETUP_URL} and`);
  });

  it('names no region on US Cloud, or when the API is not a Novu Cloud one', () => {
    expect(buildAgentSetupPrompt('https://api.novu.co')).not.toContain('--region');
    expect(buildAgentSetupPrompt('http://localhost:3000')).not.toContain('--region');
    expect(buildAgentSetupPrompt(undefined)).not.toContain('--region');
  });

  it('tells the agent to sign in to the EU region from the EU dashboard', () => {
    const prompt = buildAgentSetupPrompt('https://eu.api.novu.co');

    expect(prompt).toContain('Sign in with exactly `npx novu init --onboarding --region eu`');
    expect(prompt).toContain('continue only if its output says `API: https://eu.api.novu.co`');
    expect(prompt).not.toContain('novu@rc');
  });

  it('tells the agent to sign in to staging with the release candidate from the staging dashboard', () => {
    const prompt = buildAgentSetupPrompt('https://api.novu-staging.co/');

    expect(prompt).toContain('Use `npx novu@rc` in place of `npx novu` in every command');
    expect(prompt).toContain('Sign in with exactly `npx novu@rc init --onboarding --region staging`');
    expect(prompt).toContain('continue only if its output says `API: https://api.novu-staging.co`');
  });

  it('adds the region after the shared text, which stays the same on every deployment', () => {
    const shared = buildAgentSetupPrompt('https://api.novu.co');

    expect(buildAgentSetupPrompt('https://eu.api.novu.co').startsWith(`${shared} `)).toBe(true);
    expect(buildAgentSetupPrompt('https://api.novu-staging.co').startsWith(`${shared} `)).toBe(true);
  });
});

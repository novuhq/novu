import { describe, expect, it } from 'vitest';
import { buildConnectMcpPrompt, buildGoLivePrompts, getMcpServerUrl } from './get-started-prompts';

const US = 'https://api.novu.co';
const EU = 'https://eu.api.novu.co';
const STAGING = 'https://api.novu-staging.co';

function promptOf(apiUrl: string, id: string): string {
  return buildGoLivePrompts({ apiUrl }).find((prompt) => prompt.id === id)?.prompt ?? '';
}

describe('getMcpServerUrl', () => {
  it('gives the MCP server of the deployment the dashboard is on', () => {
    expect(getMcpServerUrl(US)).toBe('https://mcp.novu.co/');
    expect(getMcpServerUrl(EU)).toBe('https://eu.mcp.novu.co/');
    expect(getMcpServerUrl(STAGING)).toBe('https://mcp.novu-staging.co/');
  });

  it('is the address the connect prompt names', () => {
    expect(buildConnectMcpPrompt(STAGING)).toContain('https://mcp.novu-staging.co/');
  });
});

describe('buildConnectMcpPrompt', () => {
  it('installs the skills without questions, which an agent without an interactive terminal cannot answer', () => {
    expect(buildConnectMcpPrompt(US)).toMatch(/npx skills add novuhq\/skills [^`]*--agent <your id> --yes`/);
  });
});

describe('buildGoLivePrompts', () => {
  it('names no region on US Cloud', () => {
    for (const { prompt } of buildGoLivePrompts({ apiUrl: US })) {
      expect(prompt).not.toContain('--region');
    }
  });

  it('keeps every prompt on the EU region', () => {
    expect(promptOf(EU, 'digest')).toContain('--region eu');
    expect(promptOf(EU, 'digest')).toContain('https://eu.mcp.novu.co/');
    expect(promptOf(EU, 'slack')).toContain('--region eu');
    expect(promptOf(EU, 'novu-connect')).toContain('pass `--region eu` to `npx novu connect`');
  });

  it('keeps every prompt on staging', () => {
    expect(promptOf(STAGING, 'digest')).toContain('--region staging');
    expect(promptOf(STAGING, 'slack')).toContain('https://mcp.novu-staging.co/');
    expect(promptOf(STAGING, 'novu-connect')).toContain('--region staging');
  });

  it('names the workflow when there is one', () => {
    expect(buildGoLivePrompts({ apiUrl: US, workflowId: 'comment-mention' })[0].prompt).toContain('`comment-mention`');
    expect(buildGoLivePrompts({ apiUrl: US })[0].prompt).toContain('my Novu workflow');
  });
});

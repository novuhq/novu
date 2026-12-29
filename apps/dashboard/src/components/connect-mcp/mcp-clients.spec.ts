/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { CODING_AGENTS } from '@/components/onboarding/agent-setup/coding-agents';
import {
  buildClaudeInstallLink,
  buildGrokBuildInstallLink,
  buildVsCodeInstallLink,
  getMcpClient,
  MCP_CLIENTS,
  type McpClientStep,
} from './mcp-clients';

const EU = 'https://eu.mcp.novu.co/';

/** Everything a step gives the user to open, run or paste, with the config of the install links decoded. */
function contentOf(step: McpClientStep): string {
  const params = step.install?.target === 'server' ? new URL(step.install.href).searchParams : new URLSearchParams();
  const config = params.get('config') ?? '';
  const decoded = params.get('connectorUrl') ?? (config.startsWith('{') ? config : atob(config));

  const contents = [step, step.alternative].flatMap((content) => [
    content?.command,
    content?.configFile?.code,
    content?.serverUrl,
  ]);

  return [decoded, ...contents].filter(Boolean).join('\n');
}

describe('MCP_CLIENTS', () => {
  it('has every coding agent of the onboarding, and one entry for the rest', () => {
    expect(MCP_CLIENTS.map(({ id }) => id)).toEqual([...CODING_AGENTS.map(({ id }) => id), 'other']);
  });

  it.each(MCP_CLIENTS)('$label connects to the server of the region and to no other', ({ buildSteps }) => {
    const content = buildSteps(EU).map(contentOf).join('\n');

    expect(content).toContain(EU);
    expect(content.split(EU).join('')).not.toContain('mcp.novu');
  });

  it.each(MCP_CLIENTS)('$label adds the skills first and the server after them', ({ buildSteps }) => {
    const [skills, server] = buildSteps(EU).map(contentOf);

    expect(skills).toContain('novuhq/skills');
    expect(skills).not.toContain(EU);
    expect(server).toContain(EU);
  });

  it('gives the other clients steps for an id it does not know', () => {
    expect(getMcpClient('unknown').id).toBe('other');
  });
});

describe('install links', () => {
  it('gives Grok Build the server as a base64 config', () => {
    const { searchParams } = new URL(buildGrokBuildInstallLink(EU));

    expect(searchParams.get('name')).toBe('novu');
    expect(JSON.parse(atob(searchParams.get('config') ?? ''))).toEqual({ url: EU });
  });

  it('gives VS Code the server as a JSON config', () => {
    const { searchParams } = new URL(buildVsCodeInstallLink(EU));

    expect(searchParams.get('name')).toBe('novu');
    expect(JSON.parse(searchParams.get('config') ?? '')).toEqual({ type: 'http', url: EU });
  });

  it('gives Claude the server as a custom connector', () => {
    const { searchParams } = new URL(buildClaudeInstallLink(EU));

    expect(Object.fromEntries(searchParams)).toEqual({
      modal: 'add-custom-connector',
      connectorName: 'Novu',
      connectorUrl: EU,
    });
  });
});

import { buildNovuConnectRegionHint, isNovuEuApiUrl, isNovuStagingApiUrl } from '@novu/shared';

export const MCP_DOCS_URL = 'https://docs.novu.co/platform/build-with-ai/mcp';

/** The hosted Novu MCP server of the deployment the dashboard talks to. Each one reaches only its own API. */
export function getMcpServerUrl(apiUrl: string): string {
  if (isNovuEuApiUrl(apiUrl)) {
    return 'https://eu.mcp.novu.co/';
  }

  if (isNovuStagingApiUrl(apiUrl)) {
    return 'https://mcp.novu-staging.co/';
  }

  return 'https://mcp.novu.co/';
}

/**
 * The line a prompt needs when the default MCP server and the default CLI sign-in reach another deployment than the
 * one the dashboard is on. Both default to US Cloud.
 */
function buildRegionHint(apiUrl: string): string | undefined {
  if (isNovuEuApiUrl(apiUrl)) {
    return `My Novu account is in the EU region: use the MCP server at ${getMcpServerUrl(apiUrl)}, or pass \`--region eu\` when you sign the Novu CLI in.`;
  }

  if (isNovuStagingApiUrl(apiUrl)) {
    return `My Novu account is on staging: use the MCP server at ${getMcpServerUrl(apiUrl)}, or use \`npx novu@rc\` and pass \`--region staging\` when you sign the Novu CLI in.`;
  }

  return undefined;
}

function withHint(prompt: string, hint?: string): string {
  return hint ? `${prompt} ${hint}` : prompt;
}

export function buildConnectMcpPrompt(apiUrl: string): string {
  return `Connect the Novu MCP server to this coding agent. It is a remote MCP server over Streamable HTTP at ${getMcpServerUrl(apiUrl)}, and it signs in with OAuth: I will approve the sign-in in the browser. The steps for each client are at ${MCP_DOCS_URL}. When it is connected, list my Novu workflows to check that it works. Then offer to add the Novu skills, which are optional: \`npx skills add novuhq/skills --global --agent <your id> --yes\`, where your id is for example claude-code, codex, grok, github-copilot or zed.`;
}

export type GoLivePrompt = {
  id: 'digest' | 'slack' | 'novu-connect';
  label: string;
  title: string;
  description: string;
  prompt: string;
};

const WITH_NOVU =
  'Use the Novu MCP server if it is connected, otherwise the Novu CLI. Work in the Development environment only, and show me the change before you make it.';

/**
 * What a user can add after the first workflow is live. Each one is a prompt for the user's coding agent, and keeps
 * the agent on the deployment that `apiUrl` is on.
 */
export function buildGoLivePrompts({ apiUrl, workflowId }: { apiUrl: string; workflowId?: string }): GoLivePrompt[] {
  const workflow = workflowId ? `the Novu workflow \`${workflowId}\`` : 'my Novu workflow';
  const regionHint = buildRegionHint(apiUrl);

  return [
    {
      id: 'digest',
      label: 'Digest',
      title: 'Batch notifications into one email',
      description: 'Send people one email an hour, not one per event.',
      prompt: withHint(
        `Add a digest step to ${workflow}, so that a person gets one email an hour with all the events of that hour, not one email per event. Put the digest step before the email step and list the digested events in the email. ${WITH_NOVU}`,
        regionHint
      ),
    },
    {
      id: 'slack',
      label: 'Slack',
      title: 'Send notifications to Slack',
      description: 'Add a Slack step and connect your workspace.',
      prompt: withHint(
        `Add a chat step to ${workflow} that sends the notification to Slack, and tell me how to connect my Slack workspace in the Novu Integration Store so the step can deliver. ${WITH_NOVU}`,
        regionHint
      ),
    },
    {
      id: 'novu-connect',
      label: 'Novu Connect',
      title: 'Let users chat with your AI agent',
      description: 'Put your AI agent in WhatsApp, Slack or email so users can chat with it.',
      prompt: withHint(
        'Connect my AI agent to Novu so users can chat with it in WhatsApp, Slack or email. Follow the instructions in https://novu.co/agents.md. I am signed in to the Novu dashboard and will approve the sign-in when you ask.',
        buildNovuConnectRegionHint(apiUrl)
      ),
    },
  ];
}

import { isNovuEuApiUrl } from '@novu/shared';

export const MCP_DOCS_URL = 'https://docs.novu.co/platform/build-with-ai/mcp';

/** The hosted Novu MCP server of the region the dashboard talks to. */
export function getMcpServerUrl(apiUrl: string): string {
  return isNovuEuApiUrl(apiUrl) ? 'https://eu.mcp.novu.co/' : 'https://mcp.novu.co/';
}

export function buildConnectMcpPrompt(apiUrl: string): string {
  return `Connect the Novu MCP server to this coding agent. It is a remote MCP server over Streamable HTTP at ${getMcpServerUrl(apiUrl)}, and it signs in with OAuth: I will approve the sign-in in the browser. The steps for each client are at ${MCP_DOCS_URL}. When it is connected, list my Novu workflows to check that it works.`;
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

/** What a user can add after the first workflow is live. Each one is a prompt for the user's coding agent. */
export function buildGoLivePrompts(workflowId?: string): GoLivePrompt[] {
  const workflow = workflowId ? `the Novu workflow \`${workflowId}\`` : 'my Novu workflow';

  return [
    {
      id: 'digest',
      label: 'Digest',
      title: 'Batch notifications into one email',
      description: 'Send people one email an hour, not one per event.',
      prompt: `Add a digest step to ${workflow}, so that a person gets one email an hour with all the events of that hour, not one email per event. Put the digest step before the email step and list the digested events in the email. ${WITH_NOVU}`,
    },
    {
      id: 'slack',
      label: 'Slack',
      title: 'Send notifications to Slack',
      description: 'Add a Slack step and connect your workspace.',
      prompt: `Add a chat step to ${workflow} that sends the notification to Slack, and tell me how to connect my Slack workspace in the Novu Integration Store so the step can deliver. ${WITH_NOVU}`,
    },
    {
      id: 'novu-connect',
      label: 'Novu Connect',
      title: 'Let users chat with your AI agent',
      description: 'Put your AI agent in WhatsApp, Slack or email so users can chat with it.',
      prompt:
        'Connect my AI agent to Novu so users can chat with it in WhatsApp, Slack or email. Follow the instructions in https://novu.co/agents.md. I am signed in to the Novu dashboard and will approve the sign-in when you ask.',
    },
  ];
}

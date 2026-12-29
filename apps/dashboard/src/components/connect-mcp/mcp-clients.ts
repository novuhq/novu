import {
  CODING_AGENTS,
  type CodingAgentId,
  loadLastCodingAgent,
} from '@/components/onboarding/agent-setup/coding-agents';

export type McpClientId = CodingAgentId | 'other';

export type McpStepContent = {
  /** What the user runs in a terminal. */
  command?: string;
  /** What the user adds to a config file. */
  configFile?: { path: string; code: string };
  /** The server URL, for clients that ask only for it. */
  serverUrl?: string;
};

export type McpClientStep = McpStepContent & {
  title: string;
  description?: string;
  /** A link that opens the client with the Novu MCP server filled in. */
  install?: { label: string; href: string };
  /** Another way to do the same step, for when the first one does not fit. */
  alternative?: McpStepContent & { label: string };
};

/** A page about Novu in the client's own marketplace. */
export type McpClientListing = {
  marketplace: string;
  title: string;
  description: string;
  /** The link of the marketplace's own install button, not the page about the plugin. */
  install: { label: string; href: string };
};

export type McpClient = {
  id: McpClientId;
  label: string;
  /** Without an icon the picker shows a generic one. */
  icon?: string;
  buildSteps: (serverUrl: string) => McpClientStep[];
  /**
   * Set only when the listing is live. A listing adds to the steps and does not replace them, unless it connects the
   * MCP server in every region: Novu's Claude plugin has the skills but not the server.
   */
  listing?: McpClientListing;
};

const SERVER_NAME = 'novu';

const SIGN_IN = 'Your browser opens so you can approve access to your Novu organization.';

function toJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** Grok Build is the renamed Cursor: the page is on cursor.com and hands the server over to the app. */
export function buildGrokBuildInstallLink(serverUrl: string): string {
  const config = btoa(JSON.stringify({ url: serverUrl }));

  return `https://cursor.com/install-mcp?name=${SERVER_NAME}&config=${encodeURIComponent(config)}`;
}

/** VS Code's own redirect page, which opens the app with the server filled in. */
export function buildVsCodeInstallLink(serverUrl: string): string {
  const config = JSON.stringify({ type: 'http', url: serverUrl });

  return `https://vscode.dev/redirect/mcp/install?name=${SERVER_NAME}&config=${encodeURIComponent(config)}`;
}

const CLIENT_SETUPS: Record<CodingAgentId, Pick<McpClient, 'buildSteps' | 'listing'>> = {
  'grok-build': {
    buildSteps: (serverUrl) => [
      {
        title: 'Add the Novu server',
        description: 'Opens Grok Build with the server filled in. Approve it there.',
        install: { label: 'Add to Grok Build', href: buildGrokBuildInstallLink(serverUrl) },
        alternative: {
          label: 'Add it to the config file instead',
          configFile: {
            path: '~/.cursor/mcp.json',
            code: toJson({ mcpServers: { [SERVER_NAME]: { url: serverUrl } } }),
          },
        },
      },
      { title: 'Sign in to Novu', description: `Select Connect next to novu in the MCP settings. ${SIGN_IN}` },
    ],
  },
  'claude-code': {
    buildSteps: (serverUrl) => [
      {
        title: 'Add the Novu server',
        description: 'Run this in your terminal. It adds the server to all your projects.',
        command: `claude mcp add --transport http --scope user ${SERVER_NAME} ${serverUrl}`,
      },
      { title: 'Sign in to Novu', description: SIGN_IN, command: `claude mcp login ${SERVER_NAME}` },
    ],
    listing: {
      marketplace: 'Claude Marketplace',
      title: 'Add the Novu plugin too',
      description:
        'It teaches Claude how to design workflows and add the Inbox. Claude Code gets it the next time you start it with the same account.',
      install: {
        label: 'Add to Claude',
        href: 'https://claude.ai/plugins/id/18f16563-ab56-495b-869f-1793420b9a58%40anthropic-plugin-directory',
      },
    },
  },
  codex: {
    buildSteps: (serverUrl) => [
      {
        title: 'Add the Novu server',
        description: 'Run this in your terminal. It also works for the Codex app and IDE extension.',
        command: `codex mcp add ${SERVER_NAME} --url ${serverUrl}`,
      },
      { title: 'Sign in to Novu', description: SIGN_IN, command: `codex mcp login ${SERVER_NAME}` },
    ],
  },
  'github-copilot': {
    buildSteps: (serverUrl) => [
      {
        title: 'Add the Novu server',
        description: 'Opens VS Code with the server filled in. Select Install there.',
        install: { label: 'Add to VS Code', href: buildVsCodeInstallLink(serverUrl) },
        alternative: {
          label: 'Use Copilot CLI instead',
          command: `copilot mcp add --transport http ${SERVER_NAME} ${serverUrl}`,
        },
      },
      { title: 'Sign in to Novu', description: `Start the server and accept the sign-in prompt. ${SIGN_IN}` },
    ],
  },
  zed: {
    buildSteps: (serverUrl) => [
      {
        title: 'Add the Novu server',
        description: 'Add this to your Zed settings.',
        configFile: {
          path: 'settings.json',
          code: toJson({ context_servers: { [SERVER_NAME]: { url: serverUrl } } }),
        },
      },
      { title: 'Sign in to Novu', description: `Zed asks you to sign in when it connects. ${SIGN_IN}` },
    ],
  },
};

const OTHER_CLIENT: McpClient = {
  id: 'other',
  label: 'Other',
  buildSteps: (serverUrl) => [
    {
      title: 'Add a remote MCP server',
      description: 'Use this URL in Claude, ChatGPT or any client that supports remote MCP servers.',
      serverUrl,
    },
    { title: 'Sign in to Novu', description: `Choose OAuth if the client asks. ${SIGN_IN}` },
  ],
};

export const MCP_CLIENTS: McpClient[] = [
  ...CODING_AGENTS.map(({ id, label, icon }) => ({ id, label, icon, ...CLIENT_SETUPS[id] })),
  OTHER_CLIENT,
];

export function getMcpClient(id: string): McpClient {
  return MCP_CLIENTS.find((client) => client.id === id) ?? OTHER_CLIENT;
}

/** The agent the user last opened a prompt in, or the first one. */
export function getDefaultMcpClientId(): McpClientId {
  return loadLastCodingAgent().id;
}

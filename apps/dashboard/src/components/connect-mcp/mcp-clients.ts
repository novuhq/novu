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
  /** A link that opens the client with the skills or the MCP server ready to add. */
  install?: { target: 'skills' | 'server'; label: string; href: string };
  /** Another way to do the same step, for when the first one does not fit. */
  alternative?: McpStepContent & { label: string };
};

export type McpClient = {
  id: McpClientId;
  label: string;
  /** Without an icon the picker shows a generic one. */
  icon?: string;
  /**
   * The skills teach the agent how to build with Novu, and the MCP server gives it the user's account. Every guide
   * adds both, in that order: Novu has no single install for the two that works in every region.
   */
  buildSteps: (serverUrl: string) => McpClientStep[];
};

const SERVER_NAME = 'novu';

const SIGN_IN = 'Your browser opens so you can approve access to your Novu organization.';

const SKILLS_COMMAND = 'npx skills add novuhq/skills';

/** Installs the Novu skills for one agent, in all the user's projects. The agent is its id in the `skills` CLI. */
function skillsStep(skillsAgent: string): McpClientStep {
  return {
    title: 'Add the Novu skills',
    description: 'They teach your agent how to build with Novu. Run this in your terminal.',
    command: `${SKILLS_COMMAND} --global --agent ${skillsAgent}`,
  };
}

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

/**
 * Claude's "Add custom connector" dialog with the server filled in. Claude Code gets the connectors of the claude.ai
 * account it is signed in to. It opens in the browser: the desktop app's `claude://` link to the same dialog drops the
 * server. See https://claude.com/docs/connectors/building/directory-vs-custom.
 */
export function buildClaudeInstallLink(serverUrl: string): string {
  return `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Novu&connectorUrl=${encodeURIComponent(serverUrl)}`;
}

const CLIENT_SETUPS: Record<CodingAgentId, Pick<McpClient, 'buildSteps'>> = {
  'grok-build': {
    buildSteps: (serverUrl) => [
      skillsStep('grok'),
      {
        title: 'Add the Novu server',
        description: 'Opens Grok Build with the server filled in. Approve it there.',
        install: { target: 'server', label: 'Add to Grok Build', href: buildGrokBuildInstallLink(serverUrl) },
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
        title: 'Add the Novu plugin',
        description: 'It teaches Claude how to build with Novu. Use the same Claude account as in Claude Code.',
        // The link of the "Add to Claude" button on https://claude.com/marketplace/plugins/novu.
        install: {
          target: 'skills',
          label: 'Add on claude.ai',
          href: 'https://claude.ai/plugins/id/18f16563-ab56-495b-869f-1793420b9a58%40anthropic-plugin-directory',
        },
        alternative: {
          label: 'Use the terminal instead',
          command: 'claude plugin install novu --marketplace novuhq/skills',
        },
      },
      {
        title: 'Add the Novu server',
        description:
          'Opens claude.ai with the server filled in. Select Add there. On a Team or Enterprise plan, or with an API key, use the terminal.',
        install: { target: 'server', label: 'Add on claude.ai', href: buildClaudeInstallLink(serverUrl) },
        alternative: {
          label: 'Use the terminal instead',
          command: `claude mcp add --transport http --scope user ${SERVER_NAME} ${serverUrl} && claude mcp login ${SERVER_NAME}`,
        },
      },
      {
        title: 'Sign in to Novu',
        description: 'Select Connect on the Novu connector and approve access. Then restart Claude Code.',
      },
    ],
  },
  codex: {
    buildSteps: (serverUrl) => [
      skillsStep('codex'),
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
      skillsStep('github-copilot'),
      {
        title: 'Add the Novu server',
        description: 'Opens VS Code with the server filled in. Select Install there.',
        install: { target: 'server', label: 'Add to VS Code', href: buildVsCodeInstallLink(serverUrl) },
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
      skillsStep('zed'),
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
      title: 'Add the Novu skills',
      description: 'For coding agents. Chat apps such as ChatGPT need only the server in the next step.',
      command: SKILLS_COMMAND,
    },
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

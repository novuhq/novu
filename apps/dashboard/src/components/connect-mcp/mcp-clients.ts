import {
  CODING_AGENTS,
  type CodingAgentId,
  loadLastCodingAgent,
} from '@/components/onboarding/agent-setup/coding-agents';

export type McpClientId = CodingAgentId | 'other';

export type McpStepContent = {
  /** A link that opens the client with the skills or the MCP server ready to add. */
  install?: { target: 'skills' | 'server'; label: string; href: string };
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
  /** Another way to do the same step, for when the first one does not fit. */
  alternative?: McpStepContent & { label: string };
};

export type McpClient = {
  id: McpClientId;
  label: string;
  /** Without an icon the picker shows a generic one. */
  icon?: string;
  /** Adds the MCP server and signs in: what the user needs to connect. */
  buildSteps: (serverUrl: string) => McpClientStep[];
  /** Teaches the agent how to build with Novu. The connection works without it, so it is the last step and optional. */
  skillsStep: McpClientStep;
};

const SERVER_NAME = 'novu';

const APPROVE = 'Your browser opens. Sign in to Novu and approve access.';

const SKILLS_COMMAND = 'npx skills add novuhq/skills';

/** Installs the Novu skills for one agent, in all the user's projects. The agent is its id in the `skills` CLI. */
function buildSkillsStep(skillsAgent: string): McpClientStep {
  return {
    title: 'Add the Novu skills',
    description: 'They teach your agent how to build with Novu. Paste this in your terminal.',
    // `--yes` skips the installer's questions, so the step is one paste.
    command: `${SKILLS_COMMAND} --global --agent ${skillsAgent} --yes`,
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

const CLIENT_SETUPS: Record<CodingAgentId, Pick<McpClient, 'buildSteps' | 'skillsStep'>> = {
  'grok-build': {
    skillsStep: buildSkillsStep('grok'),
    buildSteps: (serverUrl) => [
      {
        title: 'Add the Novu server',
        description: 'Click the button. Grok Build opens with the server filled in. Approve it there.',
        install: { target: 'server', label: 'Add to Grok Build', href: buildGrokBuildInstallLink(serverUrl) },
        alternative: {
          label: 'Button not working? Edit the config file',
          configFile: {
            path: '~/.cursor/mcp.json',
            code: toJson({ mcpServers: { [SERVER_NAME]: { url: serverUrl } } }),
          },
        },
      },
      {
        title: 'Sign in to Novu',
        description: `In Grok Build, open the MCP servers in the settings and select Connect next to ${SERVER_NAME}. ${APPROVE}`,
      },
    ],
  },
  'claude-code': {
    skillsStep: {
      title: 'Add the Novu plugin',
      description: 'It teaches Claude how to build with Novu. Paste this in your terminal.',
      command: 'claude plugin install novu --marketplace novuhq/skills',
      alternative: {
        label: 'No claude command? Add it on claude.ai',
        // The link of the "Add to Claude" button on https://claude.com/marketplace/plugins/novu.
        install: {
          target: 'skills',
          label: 'Open claude.ai',
          href: 'https://claude.ai/plugins/id/18f16563-ab56-495b-869f-1793420b9a58%40anthropic-plugin-directory',
        },
      },
    },
    buildSteps: (serverUrl) => [
      {
        title: 'Add the Novu server',
        description: 'Open your terminal and paste this. It works in all your projects.',
        command: `claude mcp add --transport http --scope user ${SERVER_NAME} ${serverUrl}`,
        alternative: {
          label: 'No claude command? Add it on claude.ai',
          install: { target: 'server', label: 'Open claude.ai', href: buildClaudeInstallLink(serverUrl) },
        },
      },
      {
        title: 'Sign in to Novu',
        description: `Paste this in the same terminal. ${APPROVE} If you used claude.ai, select Connect on the Novu connector there instead.`,
        command: `claude mcp login ${SERVER_NAME}`,
      },
    ],
  },
  codex: {
    skillsStep: buildSkillsStep('codex'),
    buildSteps: (serverUrl) => [
      {
        title: 'Add the Novu server',
        description: 'Open your terminal and paste this. It also adds the server to the Codex app and IDE extension.',
        command: `codex mcp add ${SERVER_NAME} --url ${serverUrl}`,
      },
      {
        title: 'Sign in to Novu',
        description: `Paste this in the same terminal. ${APPROVE}`,
        command: `codex mcp login ${SERVER_NAME}`,
      },
    ],
  },
  'github-copilot': {
    skillsStep: buildSkillsStep('github-copilot'),
    buildSteps: (serverUrl) => [
      {
        title: 'Add the Novu server',
        description: 'Click the button. VS Code opens with the server filled in. Select Install there.',
        install: { target: 'server', label: 'Add to VS Code', href: buildVsCodeInstallLink(serverUrl) },
        alternative: {
          label: 'Using Copilot CLI? Paste this in your terminal',
          command: `copilot mcp add --transport http ${SERVER_NAME} ${serverUrl}`,
        },
      },
      {
        title: 'Sign in to Novu',
        description: `When the server starts, accept the sign-in prompt. ${APPROVE}`,
      },
    ],
  },
  zed: {
    skillsStep: buildSkillsStep('zed'),
    buildSteps: (serverUrl) => [
      {
        title: 'Add the Novu server',
        description: `In Zed, open Settings → AI → MCP Servers. Select Add Server, then Add Remote Server. Name it ${SERVER_NAME} and paste this URL.`,
        serverUrl,
        alternative: {
          label: 'Prefer the settings file? Add this to it',
          configFile: {
            path: 'settings.json',
            code: toJson({ context_servers: { [SERVER_NAME]: { url: serverUrl } } }),
          },
        },
      },
      { title: 'Sign in to Novu', description: `Zed asks you to sign in to the server. Accept it. ${APPROVE}` },
    ],
  },
};

const OTHER_CLIENT: McpClient = {
  id: 'other',
  label: 'Other',
  skillsStep: {
    title: 'Add the Novu skills',
    description:
      'They teach coding agents how to build with Novu. Paste this in your terminal and select your agent. Chat apps such as ChatGPT do not need them.',
    command: SKILLS_COMMAND,
  },
  buildSteps: (serverUrl) => [
    {
      title: 'Add the Novu server',
      description: `In your app's settings, find MCP servers or connectors and add a remote server. Name it ${SERVER_NAME} and paste this URL.`,
      serverUrl,
    },
    { title: 'Sign in to Novu', description: `If the app asks how to sign in, choose OAuth. ${APPROVE}` },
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

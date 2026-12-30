import { isNovuEuApiUrl, isNovuStagingApiUrl } from '@novu/shared';
import { API_HOSTNAME, WEBSITE_URL } from '@/config';
import { loadFromStorage, saveToStorage } from '@/utils/local-storage';

/** Where the agent fetches the setup instructions. The host comes from the environment (`VITE_WEBSITE_URL`). */
export const AGENT_SETUP_URL = `${WEBSITE_URL}/agent-setup.md`;

const SETUP_PROMPT = `Set up Novu notifications in this project. Fetch ${AGENT_SETUP_URL} and use it as the steps. I am signed in to the Novu dashboard and will approve the sign-in when you ask. Use the Novu Development environment only, and show me the changes before you edit files or install packages.`;

/**
 * The lines the prompt needs when the dashboard is not on US Cloud. The instructions tell the agent to run plain
 * `npx novu init --onboarding`, which signs in to US Cloud, so the prompt gives the whole sign-in command and the API
 * its output must name: an agent that misses the region then sees it before it writes any code. Only the sign-in
 * needs the flag: the commands after it use the sign-in it saved, and they print the URLs the app needs.
 */
function buildSetupRegionHint(apiUrl: string | null | undefined): string | undefined {
  if (isNovuEuApiUrl(apiUrl)) {
    return 'Important: my Novu account is in the EU region, not the US one. Sign in with exactly `npx novu init --onboarding --region eu`, and continue only if its output says `API: https://eu.api.novu.co`. The app must use that API too: give `<Inbox />` and the server client the URLs the Novu commands print.';
  }

  if (isNovuStagingApiUrl(apiUrl)) {
    return 'Important: my Novu account is on staging, not production. Use `npx novu@rc` in place of `npx novu` in every command. Sign in with exactly `npx novu@rc init --onboarding --region staging`, and continue only if its output says `API: https://api.novu-staging.co`. The app must use that API too: give `<Inbox />` and the server client the URLs the Novu commands print.';
  }

  return undefined;
}

/**
 * The setup prompt for the deployment that `apiUrl` is on. Its source is `agent-setup-prompt.md` in novuhq/skills,
 * the same text the website and the docs show. Change it there first, then copy it here word for word; only the host
 * of the link differs by environment, and the EU and staging dashboards add a line that names their region.
 */
export function buildAgentSetupPrompt(apiUrl: string | null | undefined): string {
  const hint = buildSetupRegionHint(apiUrl);

  return hint ? `${SETUP_PROMPT} ${hint}` : SETUP_PROMPT;
}

/** The setup prompt of the deployment this dashboard is on. */
export const AGENT_SETUP_PROMPT = buildAgentSetupPrompt(API_HOSTNAME);

export type CodingAgentId = 'grok-build' | 'claude-code' | 'codex' | 'github-copilot' | 'zed';

export type CodingAgent = {
  id: CodingAgentId;
  label: string;
  icon: string;
  /**
   * The agent's documented link that opens it with the prompt filled in; the user sends it there. An agent is in the
   * picker only when it has such a link that needs nothing a web page does not know, such as the project's folder.
   */
  buildPromptLink: (prompt: string) => string;
  /** A second documented or shipped link, tried when the first one opens nothing. */
  buildFallbackLink?: (prompt: string) => string;
};

const ICONS = '/images/onboarding/agent-setup/agents';

export const CODING_AGENTS: CodingAgent[] = [
  {
    id: 'grok-build',
    label: 'Grok Build',
    icon: `${ICONS}/grok-build.svg`,
    // Grok Build is the renamed Cursor and keeps Cursor's link.
    buildPromptLink: (prompt) => `https://cursor.com/link/prompt?text=${encodeURIComponent(prompt)}`,
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    icon: `${ICONS}/claude-code.svg`,
    // The Claude desktop app: a new Code session with the prompt typed in, and the user picks the project folder.
    buildPromptLink: (prompt) => `claude://code/new?q=${encodeURIComponent(prompt)}`,
    // The CLI, for users without the desktop app: a terminal with the prompt typed in. The CLI registers the link
    // after its first use.
    buildFallbackLink: (prompt) => `claude-cli://open?q=${encodeURIComponent(prompt)}`,
  },
  {
    id: 'codex',
    label: 'Codex',
    icon: `${ICONS}/codex.svg`,
    buildPromptLink: (prompt) => `codex://new?prompt=${encodeURIComponent(prompt)}`,
  },
  {
    id: 'github-copilot',
    label: 'GitHub Copilot',
    icon: `${ICONS}/github-copilot.svg`,
    // VS Code 1.140 or later: a new agent session with the prompt typed in. The link goes straight to the app,
    // because the `vscode.dev/redirect` page blocks it.
    buildPromptLink: (prompt) => `vscode://agents/new?prompt=${encodeURIComponent(prompt)}`,
    // The GitHub Copilot app, for users without VS Code.
    buildFallbackLink: (prompt) => `ghapp://session/new?prompt=${encodeURIComponent(prompt)}`,
  },
  {
    id: 'zed',
    label: 'Zed',
    icon: `${ICONS}/zed.svg`,
    buildPromptLink: (prompt) => `zed://agent?prompt=${encodeURIComponent(prompt)}`,
  },
  // Not in the picker: OpenCode's link (`opencode://new-session`) takes a prompt only together with the project's
  // local path, and Replit's link needs the prompt LZ-string compressed, for which the dashboard has no package.
];

export const DEFAULT_CODING_AGENT = CODING_AGENTS[0];

const STORAGE_KEY = 'novu-agent-setup-coding-agent';
const DATA_KEY = 'agentId';

export function getCodingAgent(id: string | null | undefined): CodingAgent {
  return CODING_AGENTS.find((agent) => agent.id === id) ?? DEFAULT_CODING_AGENT;
}

export function loadLastCodingAgent(): CodingAgent {
  return getCodingAgent(loadFromStorage<string>(STORAGE_KEY, DATA_KEY));
}

/** The agent the user opened the prompt in, when they chose one. Unlike `loadLastCodingAgent`, it does not guess. */
export function loadChosenCodingAgent(): CodingAgent | undefined {
  const id = loadFromStorage<string>(STORAGE_KEY, DATA_KEY);

  return CODING_AGENTS.find((agent) => agent.id === id);
}

export function saveLastCodingAgent(agent: CodingAgent): void {
  saveToStorage(STORAGE_KEY, agent.id, DATA_KEY);
}

import { apiHostnameManager } from './api-hostname-manager';
import { INBOX_IDENTITY, type InboxAuth } from './subscriber-token-setup';

export const NOVU_REACT_PACKAGE = '@novu/react';
export const APPLICATION_IDENTIFIER_PLACEHOLDER = '<YOUR_NOVU_APPLICATION_IDENTIFIER>';

const DEFAULT_API_URL = 'https://api.novu.co';
const DEFAULT_SOCKET_URL = 'https://ws.novu.co';

/** What a chat provider's Connect button guide teaches beyond signing the user in. */
export type ConnectButton = {
  component: 'SlackConnectButton' | 'MsTeamsConnectButton' | 'TelegramConnectButton';
  /** The provider's name in the integration, e.g. `Slack`. */
  providerName: string;
  /** What each user connects, e.g. `Slack workspace`. */
  destination: string;
  docsUrl: string;
  /**
   * Prefix of a `connectionIdentifier` per integration and user. Without one, the SDK's default is per user only, so
   * another integration's button for the same provider would reuse the connection.
   */
  connectionIdentifierPrefix?: string;
  /** Extra requirement lines for the coding agent. */
  promptNotes: string[];
};

export const CONNECT_BUTTONS = {
  slack: {
    component: 'SlackConnectButton',
    providerName: 'Slack',
    destination: 'Slack workspace',
    docsUrl: 'https://docs.novu.co/platform/integrations/chat/slack',
    connectionIdentifierPrefix: 'chconn-slack',
    promptNotes: [],
  },
  msTeams: {
    component: 'MsTeamsConnectButton',
    providerName: 'MS Teams',
    destination: 'Microsoft Teams',
    docsUrl: 'https://docs.novu.co/platform/integrations/chat/ms-teams',
    promptNotes: ['autoLinkUser defaults to true, so the per-user link is created automatically after admin consent.'],
  },
  telegram: {
    component: 'TelegramConnectButton',
    providerName: 'Telegram',
    destination: 'Telegram chat',
    docsUrl: 'https://docs.novu.co/platform/integrations/chat/telegram',
    promptNotes: [],
  },
} satisfies Record<string, ConnectButton>;

export type ConnectButtonGuideOptions = {
  integrationIdentifier: string;
  applicationIdentifier: string;
  auth: InboxAuth;
  /** The agent the user connects, when the guide is an agent's. */
  agentName?: string;
  labels?: { connect: string; connected: string };
};

/**
 * `apiUrl` and `socketUrl` for the dashboard's own servers. The SDK defaults to Novu's US servers, so EU and
 * self-hosted apps need them; the same rule as the Inbox setup prompt.
 */
function getServerProps(): string[] {
  const apiHostname = apiHostnameManager.getApiHostname();
  const socketHostname = apiHostnameManager.getWebSocketHostname();

  return [
    apiHostname !== DEFAULT_API_URL ? `apiUrl="${apiHostname}"` : '',
    socketHostname !== DEFAULT_SOCKET_URL ? `socketUrl="${socketHostname.replace(/^https:\/\//, 'wss://')}"` : '',
  ].filter(Boolean);
}

/**
 * A JSX attribute for a value from the integration or the agent. JSX strings take no escapes, so a value with a quote,
 * an entity, a brace, an angle bracket, a backslash or a line break goes in as a JSON string expression instead.
 */
function jsxAttribute(name: string, value: string): string {
  return /^[^"&{}<>\\\n]*$/.test(value) ? `${name}="${value}"` : `${name}={${JSON.stringify(value)}}`;
}

/** Text for inside a JS template literal: backslashes, backticks and `${` would otherwise change it. */
function templateLiteralText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
}

function connectionIdentifierTemplate(button: ConnectButton, integrationIdentifier: string): string | undefined {
  if (!button.connectionIdentifierPrefix) return undefined;

  return `\`${button.connectionIdentifierPrefix}-${templateLiteralText(integrationIdentifier)}-\${subscriberId}\``;
}

export function buildConnectButtonSnippet(button: ConnectButton, options: ConnectButtonGuideOptions): string {
  const identity = INBOX_IDENTITY[options.auth].connectButton;
  const connectionIdentifier = connectionIdentifierTemplate(button, options.integrationIdentifier);
  const providerProps = [
    jsxAttribute('applicationIdentifier', options.applicationIdentifier),
    ...identity.providerProps,
    ...getServerProps(),
  ];
  const buttonProps = [
    jsxAttribute('integrationIdentifier', options.integrationIdentifier),
    connectionIdentifier ? `connectionIdentifier={${connectionIdentifier}}` : '',
    options.labels ? jsxAttribute('connectLabel', options.labels.connect) : '',
    options.labels ? jsxAttribute('connectedLabel', options.labels.connected) : '',
  ].filter(Boolean);
  const readsSubscriberId = [...providerProps, ...buttonProps].some((prop) => prop.includes('subscriberId}'));
  const connectionComment = connectionIdentifier
    ? `\n// connectionIdentifier keeps one connection per ${button.providerName} integration, so another ${button.providerName} app's button never reuses it.`
    : '';

  return `import { NovuProvider, ${button.component} } from '${NOVU_REACT_PACKAGE}';

// Render it for the signed-in user: each user connects their own ${button.destination}.${identity.snippetComment}${connectionComment}
${readsSubscriberId ? "const subscriberId = 'YOUR_SUBSCRIBER_ID';\n" : ''}
<NovuProvider
${providerProps.map((prop) => `  ${prop}`).join('\n')}
>
  <${button.component}
${buttonProps.map((prop) => `    ${prop}`).join('\n')}
  />
</NovuProvider>;`;
}

export function buildConnectButtonPrompt(button: ConnectButton, options: ConnectButtonGuideOptions): string {
  const identity = INBOX_IDENTITY[options.auth].connectButton;
  const connectionIdentifier = connectionIdentifierTemplate(button, options.integrationIdentifier);
  const serverProps = getServerProps();
  const requirements = [
    `Install ${NOVU_REACT_PACKAGE} with my project's package manager.`,
    `Render <${button.component} /> inside a <NovuProvider> configured for the signed-in user.`,
    `Use applicationIdentifier="${options.applicationIdentifier}" and integrationIdentifier="${options.integrationIdentifier}". Read applicationIdentifier from an environment variable rather than hardcoding it.`,
    `Take the signed-in user's id from my app's existing auth; don't hardcode it.${identity.userIdUsage}`,
    connectionIdentifier
      ? `Pass connectionIdentifier as ${connectionIdentifier}, so each ${button.providerName} integration keeps its own connection per user.`
      : '',
    ...button.promptNotes,
    serverProps.length
      ? `Also pass ${serverProps.join(' and ')} to <NovuProvider>: they point it at this Novu server.`
      : '',
    identity.requirement,
    "Follow my app's framework, routing, styling and TypeScript conventions, and put the button somewhere sensible, such as notification settings.",
  ].filter(Boolean);
  const { goal, integration, skippedTools } = options.agentName
    ? {
        goal: `connect "${options.agentName}" to their own ${button.destination}`,
        integration: `"${options.agentName}" ${button.providerName}`,
        skippedTools: 'the Novu CLI, the agent-onboarding flow, or keyless mode',
      }
    : {
        goal: `connect their own ${button.destination} and get notifications there`,
        integration: button.providerName,
        skippedTools: 'the Novu CLI or keyless mode',
      };

  return `Add the Novu ${button.component} from ${NOVU_REACT_PACKAGE} to my app so each of my users can ${goal}.

Context: the ${integration} integration already exists in Novu. ${identity.scope}: do NOT run ${skippedTools}.

Requirements:
${requirements.map((line) => `- ${line}`).join('\n')}

Reference: ${button.docsUrl}`;
}

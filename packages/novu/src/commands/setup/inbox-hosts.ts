const US_API_HOST = 'api.novu.co';

/** The socket of each Novu Cloud API that is not the US one. The Inbox finds the US socket by itself. */
const SOCKET_URL_BY_API_HOST: Record<string, string> = {
  'eu.api.novu.co': 'wss://eu.socket.novu.co',
  'api.novu-staging.co': 'wss://socket.novu-staging.co',
};

/**
 * What an app needs to reach a Novu that is not the US cloud, as lines for the agent. `<Inbox />` and the server
 * client both talk to the US cloud unless they are told otherwise, and then show nothing and send nowhere.
 * No lines for the US cloud.
 */
export function inboxHostLines(apiUrl: string | undefined): string[] {
  const host = hostOf(apiUrl);
  if (!apiUrl || !host || host === US_API_HOST) {
    return [];
  }

  const backendUrl = apiUrl.replace(/\/+$/, '');
  const socketUrl = SOCKET_URL_BY_API_HOST[host];

  return [
    'This is not the US cloud, so the app must be told where Novu is:',
    `- Backend URL: ${backendUrl}. Pass it to <Inbox /> as backendUrl and to the @novu/api client as serverURL.`,
    socketUrl
      ? `- Socket URL: ${socketUrl}. Pass it to <Inbox /> as socketUrl.`
      : '- Socket URL: ask the user for the WebSocket address of this Novu installation, and pass it to <Inbox /> as socketUrl.',
  ];
}

/**
 * The line for the step that writes the app's server code, which comes before the Inbox step. Without `serverURL`
 * the client calls the US cloud, which does not know a key of another Novu. No line for the US cloud.
 */
export function serverClientHostLines(apiUrl: string | undefined): string[] {
  const host = hostOf(apiUrl);
  if (!apiUrl || !host || host === US_API_HOST) {
    return [];
  }

  return [
    `This is not the US cloud: create the @novu/api client with \`serverURL: '${apiUrl.replace(/\/+$/, '')}'\`. Without it the client calls the US cloud, which does not accept this key.`,
  ];
}

/**
 * What the sign-in says about where it signed in, so that a sign-in to the wrong Novu shows at once: the prompt of a
 * dashboard outside the US cloud names its region, and an agent that missed it lands on the US cloud.
 */
export function signedInHostLines(apiUrl: string | undefined): string[] {
  if (hostOf(apiUrl) === US_API_HOST) {
    return [
      'This is the US cloud. If the user said that their Novu account is in another region or on staging, stop and run this command again with `--region <region>`.',
    ];
  }

  return inboxHostLines(apiUrl);
}

function hostOf(url: string | undefined): string | undefined {
  try {
    return url ? new URL(url).host.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

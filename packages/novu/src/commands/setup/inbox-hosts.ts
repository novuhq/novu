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

function hostOf(url: string | undefined): string | undefined {
  try {
    return url ? new URL(url).host.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

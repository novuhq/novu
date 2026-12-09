import { SUBSCRIBER_TOKENS_DOCS_URL } from '@novu/shared';
import { novuServerOption } from './code-snippets';

/**
 * How the dashboard teaches an app to sign its users in to the Inbox with subscriber tokens: a backend route that
 * creates a token for the signed-in user, and `tokenEndpoint` on the frontend. Every guide, snippet and prompt reads
 * it from here so they stay the same.
 */
export const TOKEN_ENDPOINT_PATH = '/api/novu-token';

/** What the backend route does, for prompts and code comments. */
export const TOKEN_ROUTE_SUMMARY = `\`POST ${TOKEN_ENDPOINT_PATH}\` answers \`{ token }\` for the signed-in user, from \`novu.subscribers.tokens.create({}, userId)\` in \`@novu/api\`, with the Novu secret key from \`NOVU_SECRET_KEY\` (never in browser code), and 401 when nobody is signed in`;

export function tokenRouteSnippet(): string {
  return `import { Novu } from '@novu/api';

const novu = new Novu({
  secretKey: process.env.NOVU_SECRET_KEY${novuServerOption()}
});

// POST ${TOKEN_ENDPOINT_PATH}: a subscriber token for the signed-in user.
export async function POST(request: Request) {
  const user = await getSignedInUser(request); // your app's auth
  if (!user) {
    return new Response(null, { status: 401 });
  }

  const { result } = await novu.subscribers.tokens.create({}, user.id);

  return Response.json({ token: result.token });
}`;
}

/** The section of a coding-agent prompt that sets up subscriber tokens. */
export function tokenSetupPromptSection(): string {
  return `## Sign users in with subscriber tokens

Novu requires signed subscriber tokens in Production, so set them up now: the same code then works in Development and Production.

1. On the backend, add the route: ${TOKEN_ROUTE_SUMMARY}. Adapt this to the app's framework and auth:

\`\`\`ts
${tokenRouteSnippet()}
\`\`\`

2. On the frontend, pass \`tokenEndpoint="${TOKEN_ENDPOINT_PATH}"\` (\`tokenEndpoint: '${TOKEN_ENDPOINT_PATH}'\` in \`@novu/js\`) instead of \`subscriberId\`, \`subscriber\` or \`subscriberHash\`: the token says who the user is. This replaces any \`subscriberId\` shown elsewhere in this prompt.

Docs: ${SUBSCRIBER_TOKENS_DOCS_URL}`;
}

/**
 * How the dashboard's guides sign the app's users in to the Inbox: with subscriber tokens wherever they are enabled
 * (the code then works unchanged in Production, which requires them), else with a subscriber hash where the Inbox
 * checks one, else with the subscriber id alone.
 */
export type InboxAuth = 'token' | 'hash' | 'none';

export function inboxAuthOf({
  isSubscriberTokensEnabled,
  requiresHash,
}: {
  isSubscriberTokensEnabled: boolean;
  requiresHash: boolean;
}): InboxAuth {
  if (isSubscriberTokensEnabled) return 'token';

  return requiresHash ? 'hash' : 'none';
}

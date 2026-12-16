import { SUBSCRIBER_TOKENS_DOCS_URL } from '@novu/shared';
import { novuServerOption } from './code-snippets';

export const TOKEN_ENDPOINT_PATH = '/api/novu-token';

/** Mobile apps can't call a relative route: `getToken` posts to the backend's absolute URL with the app's own auth header. */
const NATIVE_TOKEN_URL = `https://api.your-app.com${TOKEN_ENDPOINT_PATH}`;

export const TOKEN_ROUTE_SUMMARY = `\`POST ${TOKEN_ENDPOINT_PATH}\` answers \`{ token }\` for the signed-in user with \`@novu/api\` and the Novu secret key from \`NOVU_SECRET_KEY\` (never in browser code): a login token from \`novu.subscribers.tokens.create({}, userId)\`, or, when the body is \`{ topicKey }\` (sent by \`<Subscription>\`), a topic grant from \`tokens.create({ topic: topicKey }, userId)\` once the app's own rule allows that user to subscribe, else 403. It answers 401 when nobody is signed in`;

/** The Inbox keeps its session until told the app's login changed. */
export const ACCOUNT_SWITCH_NOTE =
  "When the app's login changes without a page reload, tell the Inbox: call `signOut()` on logout and `signIn()` after a login or account switch (on `useNovu()` in React, or the `Novu` instance in `@novu/js`), or remount the Inbox with `key={user.id}`.";

export const TOKEN_ENDPOINT_JSX_PROP = `tokenEndpoint="${TOKEN_ENDPOINT_PATH}"`;
export const TOKEN_ENDPOINT_OPTION = `tokenEndpoint: '${TOKEN_ENDPOINT_PATH}',`;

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

  const { topicKey } = await request.json().catch(() => ({}));
  if (topicKey) {
    // <Subscription> asks for a grant to subscribe to one topic. Topic grants need @novu/api 3.22.0 or later.
    if (!(await canSubscribe(user, topicKey))) { // your app's own access rule
      return new Response(null, { status: 403 });
    }
    const { result } = await novu.subscribers.tokens.create({ topic: topicKey }, user.id);

    return Response.json({ token: result.token });
  }

  const { result } = await novu.subscribers.tokens.create({}, user.id);

  return Response.json({ token: result.token });
}`;
}

/** `<NovuProvider getToken>` for React Native, indented to sit among the provider's props. */
export function nativeGetTokenProp(indent: string): string {
  return `getToken={async (request) => {
  const response = await fetch('${NATIVE_TOKEN_URL}', {
    method: 'POST',
    headers: { Authorization: \`Bearer \${authToken}\`, 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  // 401 or 403: nobody is signed in, or the topic grant was refused, so Novu signs the Inbox out.
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error(\`Novu token request failed with \${response.status}\`);

  return (await response.json()).token;
}}`.replace(/\n(?=.)/g, `\n${indent}`);
}

/** React Native apps sign in with `getToken`: a mobile app can't call a relative route or rely on cookies. */
export type InboxPlatform = 'web' | 'native';

const FRONTEND_TOKEN_STEP: Record<InboxPlatform, string> = {
  web: `pass \`${TOKEN_ENDPOINT_JSX_PROP}\` (\`${TOKEN_ENDPOINT_OPTION.slice(0, -1)}\` in \`@novu/js\`). On React Native, pass \`getToken\` instead: it posts to the route's absolute URL (${NATIVE_TOKEN_URL}) with the app's own auth header.`,
  native: `pass \`getToken\` to \`<NovuProvider>\`: it posts to the route's absolute URL (${NATIVE_TOKEN_URL}) with the app's own auth header.`,
};

export function tokenSetupPromptSection(platform: InboxPlatform = 'web'): string {
  return `## Sign users in with subscriber tokens

Novu requires signed subscriber tokens in Production, so set them up now: the same code then works in Development and Production.

1. On the backend, install \`@novu/api\` and add the route: ${TOKEN_ROUTE_SUMMARY}. Adapt this to the app's framework and auth:

\`\`\`ts
${tokenRouteSnippet()}
\`\`\`

2. On the frontend, ${FRONTEND_TOKEN_STEP[platform]} The token says who the user is, so the Inbox takes no subscriber id or hash.

3. ${ACCOUNT_SWITCH_NOTE}

Docs: ${SUBSCRIBER_TOKENS_DOCS_URL}`;
}

/** The Next.js and React prompts' step that says who the user is, in token mode. */
export function tokenPromptStep(step: number): string {
  return `### Step ${step}: Subscriber Token Route
**Objective**: Sign the user in with a subscriber token from the app's backend

**Actions**:
1. Add the backend route from "Sign users in with subscriber tokens" below, using the app's existing auth (Clerk, NextAuth, Firebase, Supabase, custom)
2. Pass the token source to the component:
\`\`\`typescript
${TOKEN_ENDPOINT_JSX_PROP}
\`\`\`

**Validation**:
- [ ] The route answers 401 when nobody is signed in
- [ ] The component takes no subscriber id or hash: the token says who the user is`;
}

const HMAC_INSTRUCTIONS = `compute subscriberHash on the server as the hex HMAC-SHA256 of the subscriber id, keyed with the Novu secret key from an environment variable (NOVU_SECRET_KEY), and pass it to the client. Never put the secret key in browser code. Docs: ${SUBSCRIBER_TOKENS_DOCS_URL}`;

const SUBSCRIBER_ID_SECTION = `## Subscriber ID

Use the app's existing auth (Clerk, NextAuth, Firebase, Supabase or custom) to pass the signed-in user's unique id as \`subscriber\`.`;

export type InboxAuth = 'token' | 'hash' | 'none';

/** What a guide or prompt teaches about who the user is, for one way of signing the Inbox in. */
export type InboxIdentity = {
  /** `<Inbox />` props in the integration store's setup prompt. */
  setupPromptProps: string;
  setupPromptSection: string;
  connectButton: {
    providerProps: string[];
    /** Whether `providerProps` read the snippet's `subscriberId`. */
    usesSubscriberId: boolean;
    /** Where the snippet's `subscriberId` must come from, when only a connection identifier reads it. */
    subscriberIdSource: string;
    snippetComment: string;
    requirements: string[];
    scope: string;
    userIdUsage: string;
  };
  /**
   * The framework guides and prompts teach `subscriberId` whether or not the environment checks a hash, so they only
   * tell token mode apart.
   */
  guide: GuideIdentity;
};

/** Who the user is in the framework guides and prompts: the parts every framework shares. */
export type GuideIdentity = {
  kind: 'subscriberId' | 'token';
  /** The `npx add-inbox` CLI only knows `--subscriberId`. */
  offersCli: boolean;
  jsxProp(subscriberId: string): string;
  objectProp: string;
  /** Appended to a full framework prompt. */
  promptSuffix(platform: InboxPlatform): string;
  /** The generic prompt's "Configuration Details" line. */
  configDetail(subscriberId: string): string;
  /** Per-framework prompts: the component requirement, refinement area and deliverable. */
  componentRequirement: string;
  refinement: string;
  deliverable: string;
  /** Per-framework prompts: the "Always Do" rule, given the framework's own subscriber id wording. */
  rule(subscriberIdRule: string): string;
  /** React Native's `<NovuProvider>`: the layout's props and the identity prop, indented to sit among its props. */
  native: { layoutProps: string; prop(indent: string): string };
  /** The condensed (Cursor deep link) prompt. */
  condensed: {
    /** The snippet's comment line, for frameworks without a JSX snippet. */
    comment(subscriberId: string, platform: InboxPlatform): string;
    section(subscriberId: string, platform: InboxPlatform): string;
    rule: string;
    check: string;
  };
};

const SUBSCRIBER_ID_GUIDE: GuideIdentity = {
  kind: 'subscriberId',
  offersCli: true,
  jsxProp: (subscriberId) => `subscriberId="${subscriberId}"`,
  objectProp: "subscriber: 'YOUR_SUBSCRIBER_ID',",
  promptSuffix: () => '',
  configDetail: (subscriberId) => `Subscriber ID: ${subscriberId}`,
  componentRequirement: 'Include inline subscriber detection and appearance configuration',
  refinement: 'Optimize subscriber detection logic',
  deliverable: 'Subscriber detection with fallback mechanism',
  rule: (subscriberIdRule) => `**Subscriber ID Management**: ${subscriberIdRule}`,
  native: { layoutProps: '', prop: () => 'subscriberId="YOUR_SUBSCRIBER_ID"' },
  condensed: {
    comment: (subscriberId) => `// subscriberId: "${subscriberId}"`,
    section: (subscriberId) => `## Subscriber ID

Use the app's existing auth system to get a unique user identifier for subscriberId. Check for Clerk, NextAuth, Firebase, Supabase, or custom auth. If no auth system exists, use the provided subscriberId "${subscriberId}".`,
    rule: 'Use the existing auth system to source subscriberId when available',
    check: 'Is subscriberId sourced from the auth system when available?',
  },
};

const TOKEN_SNIPPET_COMMENT: Record<InboxPlatform, string> = {
  web: `// ${TOKEN_ENDPOINT_OPTION.slice(0, -1)}`,
  native: `// getToken: posts to ${NATIVE_TOKEN_URL} with the app's own auth header`,
};

const TOKEN_GUIDE: GuideIdentity = {
  kind: 'token',
  offersCli: false,
  jsxProp: () => TOKEN_ENDPOINT_JSX_PROP,
  objectProp: TOKEN_ENDPOINT_OPTION,
  promptSuffix: (platform) => `\n\n${tokenSetupPromptSection(platform)}\n`,
  configDetail: () => `Sign-in: subscriber tokens from \`POST ${TOKEN_ENDPOINT_PATH}\``,
  componentRequirement: 'Include the token source and inline appearance configuration',
  refinement: `Check that the \`${TOKEN_ENDPOINT_PATH}\` route answers 401 when nobody is signed in`,
  deliverable: `Backend route \`POST ${TOKEN_ENDPOINT_PATH}\` that mints a subscriber token for the signed-in user`,
  rule: () =>
    `**Subscriber Tokens**: Sign users in with a subscriber token from the backend route \`POST ${TOKEN_ENDPOINT_PATH}\` (see "Sign users in with subscriber tokens" below). The token says who the user is.`,
  native: { layoutProps: '{ authToken }: { authToken: string }', prop: nativeGetTokenProp },
  condensed: {
    comment: (_, platform) => TOKEN_SNIPPET_COMMENT[platform],
    section: (_, platform) => tokenSetupPromptSection(platform),
    rule: `Sign the user in through the \`${TOKEN_ENDPOINT_PATH}\` token route; pass no subscriber id or hash`,
    check: `Does the backend route mint the subscriber token, and does the Inbox get it from \`${TOKEN_ENDPOINT_PATH}\`?`,
  },
};

export const INBOX_IDENTITY: Record<InboxAuth, InboxIdentity> = {
  token: {
    setupPromptProps: ` ${TOKEN_ENDPOINT_JSX_PROP}`,
    setupPromptSection: tokenSetupPromptSection(),
    connectButton: {
      providerProps: [TOKEN_ENDPOINT_JSX_PROP],
      usesSubscriberId: false,
      subscriberIdSource: `the same user id your ${TOKEN_ENDPOINT_PATH} route passes to novu.subscribers.tokens.create`,
      snippetComment: `
// tokenEndpoint is your backend route: ${TOKEN_ROUTE_SUMMARY.replace(/`/g, '')}.
// ${ACCOUNT_SWITCH_NOTE}`,
      requirements: [
        `Sign the user in with a subscriber token: pass ${TOKEN_ENDPOINT_JSX_PROP} to <NovuProvider> instead of subscriberId, and add that backend route: ${TOKEN_ROUTE_SUMMARY}. Docs: ${SUBSCRIBER_TOKENS_DOCS_URL}`,
        ACCOUNT_SWITCH_NOTE,
      ],
      scope: 'Change the frontend, plus one server endpoint or loader for the subscriber token',
      userIdUsage: '',
    },
    guide: TOKEN_GUIDE,
  },
  hash: {
    setupPromptProps: ' subscriber="SUBSCRIBER_ID" subscriberHash="SUBSCRIBER_HASH"',
    setupPromptSection: `${SUBSCRIBER_ID_SECTION}

## Subscriber hash

This environment requires HMAC. On the server, compute \`subscriberHash\` as the hex HMAC-SHA256 of the subscriber id, keyed with the Novu secret key read from an environment variable (\`NOVU_SECRET_KEY\`), and pass it to the client. Never put the secret key in browser code. Docs: ${SUBSCRIBER_TOKENS_DOCS_URL}`,
    connectButton: {
      providerProps: ['subscriberId={subscriberId}', 'subscriberHash={subscriberHash}'],
      usesSubscriberId: true,
      subscriberIdSource: '',
      snippetComment: `
// This environment requires HMAC: compute subscriberHash on your server (HMAC-SHA256 of the subscriber id,
// keyed with your Novu secret key) and pass it in. Never put the secret key in browser code.`,
      requirements: [
        `This environment requires HMAC: ${HMAC_INSTRUCTIONS} Pass it to <NovuProvider> as subscriberHash.`,
      ],
      scope: 'Change the frontend, plus one server endpoint or loader for the subscriber hash',
      userIdUsage: ' Pass it as subscriberId.',
    },
    guide: SUBSCRIBER_ID_GUIDE,
  },
  none: {
    setupPromptProps: ' subscriber="SUBSCRIBER_ID"',
    setupPromptSection: SUBSCRIBER_ID_SECTION,
    connectButton: {
      providerProps: ['subscriberId={subscriberId}'],
      usesSubscriberId: true,
      subscriberIdSource: '',
      snippetComment: '',
      requirements: [],
      scope: 'This is a frontend change only',
      userIdUsage: ' Pass it as subscriberId.',
    },
    guide: SUBSCRIBER_ID_GUIDE,
  },
};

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

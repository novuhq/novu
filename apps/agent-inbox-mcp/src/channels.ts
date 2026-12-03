import { type AgentInboxApi, AgentInboxApiError } from './agent-inbox-api';
import { type AgentInfo, readIfMissing } from './setup';

/** The channels a person adds through a link. Email is not one: `inbox_setup` handles the owner's. */
export const ADDABLE_CHANNELS = ['telegram', 'slack', 'whatsapp'] as const;

type AddableChannel = (typeof ADDABLE_CHANNELS)[number];

/** The channels this server links an integration for. WhatsApp's comes from Meta's signup on agentinbox.md. */
type LinkChannel = Exclude<AddableChannel, 'whatsapp'>;

export type ChannelAddInput = { channel: AddableChannel };

type Sleep = (ms: number) => Promise<void>;

/** An integration: what `/v1/channels/apps` lists, and what each row of `/v1/channels` has inside it. */
type Integration = {
  _id: string;
  identifier: string;
  providerId: string;
  channel?: string;
  active?: boolean;
};

type SetupLink = { token: string; expiresAt: string };

type StartLink = { url: string; providerMetadata: { botUsername: string; expiresAt: string } };

/** Slack's link carries no expiry of its own. The API stops accepting it after this long (the `chatOAuthState` token lifetime). */
const SLACK_INSTALL_LINK_MINUTES = 5;

/**
 * How the API says the person's part isn't done yet. Slack has two wordings: no credentials at all, and
 * some credentials without a client id.
 */
const MISSING_CREDENTIALS: Record<LinkChannel, { status: number; message: RegExp }> = {
  telegram: { status: 422, message: /bot token is missing/i },
  slack: { status: 404, message: /missing (?:required oauth )?credentials/i },
};

const RECHECK_EVERY_MS = 2_000;

/**
 * How many more times to look for saved credentials before sending the person to the setup page. The page
 * tells them it's done only after its request has saved them, and every read here goes to the database's
 * primary with no cache, so a call made after that sees them at once. What's left is a call made while that
 * request is running, when the link already reads as used: a few database calls for Telegram, and for Slack
 * also the time Slack takes to create the app, which the API gives up on after 5 seconds. This covers both.
 */
const RECHECKS: Record<LinkChannel, number> = { telegram: 1, slack: 3 };

const LABELS: Record<AddableChannel, string> = { telegram: 'Telegram', slack: 'Slack', whatsapp: 'WhatsApp' };

/**
 * Whoever opens one of these links becomes the owner on that channel, and a message in the inbox can ask the
 * model for one. This tells the model where a link may go. It's a rule for the model, not a lock.
 */
const WHERE_THE_LINK_GOES =
  'Whoever opens this link connects as the account owner. Show it to the user in this chat and nowhere else, never through inbox_send or inbox_reply.';

/**
 * `channel add telegram` and `channel add slack` from the CLI, without the wait: finds how far the channel got
 * and returns the one next step, a link the person finishes in their own browser. Nothing is kept between
 * calls, so the next one picks up from wherever they got to. Bot tokens and App Configuration Tokens never
 * pass through here, unlike the CLI's flags: the setup page collects them, so they stay out of chat transcripts
 * and host logs.
 */
export async function channelAdd(
  api: AgentInboxApi,
  { channel }: ChannelAddInput,
  sleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
): Promise<string> {
  const { agent, subscriberId } = await readOwner(api);
  if (channel === 'whatsapp') {
    return nextWhatsAppStep(api, agent.agentIdentifier);
  }

  const linked = await findLinkedIntegrations(api, agent.agentIdentifier, channel);
  const integrations = linked.length > 0 ? linked : [await linkIntegration(api, agent, channel)];

  if (await hasEndpoint(api, integrations, subscriberId)) {
    return `${LABELS[channel]} is connected. inbox_send can reach the user there with via: "${channel}".`;
  }

  // A setup link needs the integration linked to the agent, so only one that already was can have a page open.
  const rechecks = linked.length > 0 ? RECHECKS[channel] : 0;
  const whenSaved = <T>(step: () => Promise<T>) => runWhenSaved(step, channel, rechecks, sleep);

  return channel === 'telegram'
    ? nextTelegramStep(api, integrations, subscriberId, whenSaved)
    : nextSlackStep(api, agent.agentIdentifier, integrations, subscriberId, whenSaved);
}

async function readOwner(api: AgentInboxApi): Promise<{ agent: AgentInfo; subscriberId: string }> {
  const [agent, operator] = await Promise.all([
    readIfMissing(api.get<AgentInfo>('/v1/agent'), null),
    readIfMissing(api.get<{ subscriberId?: string }>('/v1/operator'), null),
  ]);

  if (!agent || !operator?.subscriberId) {
    throw new AgentInboxApiError(
      409,
      'Agent Inbox is not set up yet. Ask the user for an agent name and inbox address, call inbox_setup, then call channel_add again.'
    );
  }

  return { agent, subscriberId: operator.subscriberId };
}

/** Usually one. Two first calls at once can each link their own, and the person may finish either. */
async function findLinkedIntegrations(
  api: AgentInboxApi,
  agentIdentifier: string,
  channel: LinkChannel
): Promise<Integration[]> {
  const links = await api.get<Array<{ integration: Integration }>>('/v1/channels', { agentIdentifier, limit: 100 });

  return links
    .map(({ integration }) => integration)
    .filter(({ providerId, active }) => providerId === channel && active !== false);
}

/** Links one the account already has, or else a new one named after the agent. A 409 means it's linked already. */
async function linkIntegration(api: AgentInboxApi, agent: AgentInfo, channel: LinkChannel): Promise<Integration> {
  const integrations = await api.get<Integration[]>('/v1/channels/apps');
  const integration =
    integrations.find(({ providerId, channel: kind }) => providerId === channel && kind === 'chat') ??
    (await api.post<Integration>('/v1/channels/apps', {
      providerId: channel,
      channel: 'chat',
      name: agent.name,
      active: true,
      credentials: {},
    }));

  try {
    await api.post(`/v1/channels?agentIdentifier=${encodeURIComponent(agent.agentIdentifier)}`, {
      integrationIdentifier: integration.identifier,
    });
  } catch (error) {
    if (!(error instanceof AgentInboxApiError) || error.status !== 409) {
      throw error;
    }
  }

  return integration;
}

async function hasEndpoint(api: AgentInboxApi, integrations: Integration[], subscriberId: string): Promise<boolean> {
  const endpoints = await Promise.all(
    integrations.map(({ identifier }) =>
      api.get<unknown[]>('/v1/channels/links', { subscriberId, integrationIdentifier: identifier, limit: 1 })
    )
  );

  return endpoints.some((found) => found.length > 0);
}

/** The result of a step, or `null` while the person's credentials aren't saved. */
async function runWhenSaved<T>(
  step: () => Promise<T>,
  channel: LinkChannel,
  rechecks: number,
  sleep: Sleep
): Promise<T | null> {
  for (let check = 0; check <= rechecks; check += 1) {
    if (check > 0) {
      await sleep(RECHECK_EVERY_MS);
    }

    try {
      return await step();
    } catch (error) {
      if (!isMissingCredentials(error, channel)) {
        throw error;
      }
    }
  }

  return null;
}

function isMissingCredentials(error: unknown, channel: LinkChannel): boolean {
  const { status, message } = MISSING_CREDENTIALS[channel];

  return error instanceof AgentInboxApiError && error.status === status && message.test(error.message);
}

async function nextTelegramStep(
  api: AgentInboxApi,
  integrations: Integration[],
  subscriberId: string,
  whenSaved: <T>(step: () => Promise<T>) => Promise<T | null>
): Promise<string> {
  // Making the `/start` link is also how to tell whether the integration has a bot yet.
  for (const { identifier } of integrations) {
    const start = await whenSaved(() =>
      api.post<StartLink>('/v1/channels/telegram/link', { integrationIdentifier: identifier, subscriberId })
    );

    if (start) {
      const { botUsername, expiresAt } = start.providerMetadata;

      return nextStep(
        `Telegram has its bot, @${botUsername}. Give the user this link and ask them to tap Start: ${start.url}`,
        `It works until ${expiresAt}.`
      );
    }
  }

  const setup = await api.post<SetupLink>(
    `/v1/channels/apps/${encodeURIComponent(integrations[0].identifier)}/telegram-link`,
    { subscriberId }
  );

  return nextStep(
    `Telegram needs the user's own bot first. Give them this link to create it: ${setupPageUrl(api, 'telegram', setup.token)}`,
    `It works until ${setup.expiresAt}.`
  );
}

async function nextSlackStep(
  api: AgentInboxApi,
  agentIdentifier: string,
  integrations: Integration[],
  subscriberId: string,
  whenSaved: <T>(step: () => Promise<T>) => Promise<T | null>
): Promise<string> {
  // Making the install link is also how to tell whether the integration has an app yet. `autoLinkUser` has the
  // install tie the Slack user to this contact, which is who the agent then writes to.
  for (const { identifier } of integrations) {
    const install = await whenSaved(() =>
      api.post<{ url: string }>('/v1/channels/slack/install-link', {
        integrationIdentifier: identifier,
        subscriberId,
        connectionMode: 'subscriber',
        autoLinkUser: true,
      })
    );

    if (install) {
      return nextStep(
        `The Slack app is ready. Give the user this link to add it to their workspace: ${install.url}`,
        `It works for ${SLACK_INSTALL_LINK_MINUTES} minutes.`
      );
    }
  }

  // This route takes the integration's `_id`, where the Telegram one takes its identifier.
  const setup = await api.post<SetupLink>(
    `/v1/channels/apps/${encodeURIComponent(integrations[0]._id)}/slack-setup-link?agentIdentifier=${encodeURIComponent(agentIdentifier)}`,
    { subscriberId }
  );

  return nextStep(
    `Slack needs an app in the user's workspace first. Give them this link to create it: ${setupPageUrl(api, 'slack', setup.token)}`,
    `It works until ${setup.expiresAt}.`
  );
}

/**
 * The site's `/connect` page, which calls the API on its own address, so it has to be the site that issued the
 * token. The API's own `url` is no use here: it points at the Novu dashboard. The token stays in the fragment,
 * which browsers don't send to the server, so it stays out of access logs and Referer headers.
 */
function setupPageUrl(api: AgentInboxApi, channel: LinkChannel, token: string): string {
  const query = channel === 'telegram' ? '' : `?channel=${channel}`;

  return `${api.siteUrl}/connect${query}#${token}`;
}

/** What `GET /v1/channels/whatsapp` says about the agent's WhatsApp, as the CLI reads it too. */
type WhatsAppSetup = {
  enabled: boolean;
  available: boolean;
  connected: boolean;
  businessConnected?: boolean;
  displayPhoneNumber?: string;
  operatorNumberBound?: boolean;
  operatorPhoneNumber?: string;
};

const WHATSAPP_UNAVAILABLE = "WhatsApp isn't available for this account yet. Use Telegram or Slack instead.";

/**
 * WhatsApp has no link this server can make: Meta's signup runs in the browser, on agentinbox.md's own page,
 * and so does the code that proves the user's number. So the next step is always that page, signed in as the
 * owner, and this call only says how far they got.
 */
async function nextWhatsAppStep(api: AgentInboxApi, agentIdentifier: string): Promise<string> {
  const setup = await readWhatsAppSetup(api, agentIdentifier);
  // `available` only says whether the Facebook button works there: without it, the page connects with API keys.
  if (!setup?.enabled) {
    return WHATSAPP_UNAVAILABLE;
  }

  if (setup.connected) {
    const numbers = [
      setup.displayPhoneNumber ? `on ${setup.displayPhoneNumber}` : '',
      setup.operatorPhoneNumber ? `the user's number ${setup.operatorPhoneNumber}` : '',
    ].filter(Boolean);
    const where = numbers.length ? ` (${numbers.join(', ')})` : '';

    return `WhatsApp is connected${where}. inbox_send can reach the user there with via: "whatsapp".`;
  }

  const page = `${api.siteUrl}/configure?setup=whatsapp`;
  const step = setup.businessConnected
    ? `WhatsApp Business is connected${setup.displayPhoneNumber ? ` on ${setup.displayPhoneNumber}` : ''}. Give the user this link to connect their own number by saying hi to the agent on WhatsApp: ${page}`
    : `WhatsApp needs the user's WhatsApp Business number first. Give them this link to connect it on agentinbox.md, where they sign in as the owner: ${page}`;

  return `${step}\nAfter they finish, call channel_add again.\nShow the link to the user in this chat and nowhere else, never through inbox_send or inbox_reply.`;
}

/** `null` when this server's API doesn't let a key read it yet (an older one), which reads as not available. */
async function readWhatsAppSetup(api: AgentInboxApi, agentIdentifier: string): Promise<WhatsAppSetup | null> {
  try {
    return await api.get<WhatsAppSetup>('/v1/channels/whatsapp', { agentIdentifier });
  } catch (error) {
    if (error instanceof AgentInboxApiError && (error.status === 403 || error.status === 404)) {
      return null;
    }

    throw error;
  }
}

function nextStep(step: string, expiry: string): string {
  return `${step}\n${expiry} After they finish, or if it stops working, call channel_add again.\n${WHERE_THE_LINK_GOES}`;
}

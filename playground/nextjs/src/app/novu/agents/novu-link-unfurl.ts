/**
 * Slack unfurls for links into the Novu dashboard, built from the live Novu API: an agent's channels and settings, a
 * workflow's steps and status, or a list's contents. Used by `custom-code-agent`'s `onPlatformEvent`.
 */

type Block = Record<string, unknown>;
export type SlackUnfurl = { color?: string; blocks: Block[] };

const NOVU_LOGO = 'https://avatars.githubusercontent.com/u/77433905?v=4';
const NOVU_PINK = '#DD2450';

const STEP_ICONS: Record<string, string> = {
  in_app: '🔔',
  email: '✉️',
  sms: '💬',
  push: '📱',
  chat: '💭',
  delay: '⏱️',
  digest: '📦',
  throttle: '🚦',
  custom: '⚙️',
  http_request: '🌐',
};

const PROVIDER_NAMES: Record<string, string> = {
  slack: 'Slack',
  msteams: 'Teams',
  telegram: 'Telegram',
  'whatsapp-business': 'WhatsApp',
  'novu-web-chat': 'Web chat',
  'novu-email': 'Email',
};

interface AgentData {
  name: string;
  identifier: string;
  description?: string;
  active: boolean;
  runtime?: string;
  behavior?: { subscriberAccess?: string; replyPolicy?: string };
  updatedAt: string;
}

interface AgentLink {
  integration: { providerId: string };
  connectedAt?: string | null;
}

interface WorkflowData {
  name: string;
  workflowId: string;
  description?: string;
  status?: string;
  active?: boolean;
  tags?: string[];
  steps: Array<{ type: string; name: string }>;
  updatedAt: string;
  lastTriggeredAt?: string | null;
}

async function novuApi<T>(path: string): Promise<T | null> {
  return (await novuBody<{ data: T }>(path))?.data ?? null;
}

async function novuBody<T>(path: string): Promise<T | null> {
  const key = process.env.NOVU_SECRET_KEY;
  // The same settings as the playground's other server helpers; NOVU_API_URL is what the bridge itself uses.
  const base =
    process.env.NOVU_API_BASE_URL ??
    process.env.NOVU_API_URL ??
    process.env.NEXT_PUBLIC_NOVU_BACKEND_URL ??
    'https://api.novu.co';
  if (!key) return null;

  try {
    const response = await fetch(`${base.replace(/\/$/, '')}${path}`, {
      headers: { Authorization: `ApiKey ${key}` },
      signal: AbortSignal.timeout(3000),
    });

    return response.ok ? ((await response.json()) as T) : null;
  } catch {
    return null;
  }
}

const enc = encodeURIComponent;

/** Slack rejects a text object over 3,000 characters (2,000 in a field), and a preview should stay short anyway. */
function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Every link of an agent, following the cursor (a few pages at most). */
async function allAgentLinks(identifier: string): Promise<AgentLink[] | null> {
  const links: AgentLink[] = [];
  let after: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const body = await novuBody<{ data: AgentLink[]; next?: string | null }>(
      `/v1/agents/${enc(identifier)}/integrations?limit=100${after ? `&after=${enc(after)}` : ''}`
    );
    if (!body) return page === 0 ? null : links;
    links.push(...body.data);
    if (!body.next) break;
    after = body.next;
  }

  return links;
}

let keyEnvironmentSlug: Promise<string | null> | undefined;

/** The slug of the environment NOVU_SECRET_KEY belongs to, as dashboard URLs show it (`/env/<slug>/…`). */
function environmentSlugOfKey(): Promise<string | null> {
  keyEnvironmentSlug ??= (async () => {
    const [current, all] = await Promise.all([
      novuApi<{ _id: string }>('/v1/environments/me'),
      novuApi<Array<{ _id: string; slug?: string }>>('/v1/environments'),
    ]);

    const slug = all?.find((environment) => environment._id === current?._id)?.slug ?? null;
    // Ask again next time when the lookup failed.
    if (!slug) keyEnvironmentSlug = undefined;

    return slug;
  })();

  return keyEnvironmentSlug;
}

/** Slack renders this in the reader's own time zone, with the text after `|` as the fallback. */
function slackDate(iso: string | null | undefined, fallback = 'never'): string {
  if (!iso) return fallback;
  const seconds = Math.floor(new Date(iso).getTime() / 1000);

  return `<!date^${seconds}^{date_short_pretty} at {time}|${iso}>`;
}

function titleCase(value: string | undefined): string {
  return value ? value.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '—';
}

function context(kind: string, updatedAt?: string): Block {
  return {
    type: 'context',
    elements: [
      { type: 'image', image_url: NOVU_LOGO, alt_text: 'Novu' },
      { type: 'mrkdwn', text: `*Novu* · ${kind}${updatedAt ? ` · updated ${slackDate(updatedAt)}` : ''}` },
    ],
  };
}

function buttons(...items: Array<{ text: string; url: string; primary?: boolean }>): Block {
  return {
    type: 'actions',
    elements: items.map((item, index) => ({
      type: 'button',
      action_id: `novu_unfurl_open_${index}`,
      text: { type: 'plain_text', text: item.text, emoji: true },
      url: item.url,
      ...(item.primary ? { style: 'primary' } : {}),
    })),
  };
}

function headline(url: string, title: string, subtitle: string): Block {
  return {
    type: 'section',
    text: { type: 'mrkdwn', text: `*<${url}|${clip(title, 150)}>*\n${clip(subtitle, 300)}` },
    accessory: { type: 'image', image_url: NOVU_LOGO, alt_text: 'Novu' },
  };
}

function fields(entries: Array<[string, string]>): Block {
  return { type: 'section', fields: entries.map(([label, value]) => ({ type: 'mrkdwn', text: `*${label}*\n${clip(value, 1900)}` })) };
}

async function agentUnfurl(url: URL, base: string, identifier: string): Promise<SlackUnfurl | null> {
  const [agent, links] = await Promise.all([
    novuApi<AgentData>(`/v1/agents/${enc(identifier)}`),
    allAgentLinks(identifier),
  ]);
  if (!agent) return null;

  const connected = new Map<string, number>();
  for (const link of links ?? []) {
    if (!link.connectedAt) continue;
    const name = PROVIDER_NAMES[link.integration.providerId] ?? titleCase(link.integration.providerId);
    connected.set(name, (connected.get(name) ?? 0) + 1);
  }
  const channels = [...connected].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name)).join(' · ');

  return {
    color: NOVU_PINK,
    blocks: [
      headline(url.href, `🤖 ${agent.name}`, agent.description || `Agent \`${agent.identifier}\` on Novu`),
      fields([
        ['Status', agent.active ? '🟢 Active' : '⚪️ Paused'],
        ['Runtime', titleCase(agent.runtime)],
        ['Connected channels', channels || 'None yet'],
        ['Reply policy', titleCase(agent.behavior?.replyPolicy)],
      ]),
      context('Agent', agent.updatedAt),
      buttons(
        { text: 'Open agent', url: url.href, primary: true },
        { text: 'Integrations', url: `${base}/agents/${enc(agent.identifier)}/integrations` }
      ),
    ],
  };
}

async function workflowUnfurl(url: URL, base: string, slug: string): Promise<SlackUnfurl | null> {
  const workflow = await novuApi<WorkflowData>(`/v2/workflows/${enc(slug)}`);
  if (!workflow) return null;

  const pipeline = workflow.steps.map((step) => `${STEP_ICONS[step.type] ?? '•'} ${step.name}`).join('  →  ');
  const active = workflow.active ?? workflow.status === 'ACTIVE';

  return {
    color: NOVU_PINK,
    blocks: [
      headline(url.href, `⚡ ${workflow.name}`, workflow.description || `Workflow \`${workflow.workflowId}\``),
      { type: 'section', text: { type: 'mrkdwn', text: clip(pipeline, 2900) || '_No steps yet_' } },
      fields([
        ['Status', active ? '🟢 Active' : '⚪️ Inactive'],
        ['Steps', String(workflow.steps.length)],
        ['Tags', workflow.tags?.length ? workflow.tags.map((tag) => `\`${tag}\``).join(' ') : '—'],
        ['Last triggered', slackDate(workflow.lastTriggeredAt)],
      ]),
      context('Workflow', workflow.updatedAt),
      buttons(
        { text: 'Open workflow', url: `${base}/workflows/${enc(slug)}`, primary: true },
        { text: 'Trigger', url: `${base}/workflows/${enc(slug)}/trigger` },
        { text: 'Activity', url: `${base}/workflows/${enc(slug)}/activity` }
      ),
    ],
  };
}

async function listUnfurl(url: URL, base: string, kind: 'agents' | 'workflows'): Promise<SlackUnfurl | null> {
  const SHOWN = 6;
  let list: { names: string[]; total: number } | null = null;
  if (kind === 'agents') {
    const body = await novuBody<{ data: AgentData[]; totalCount?: number }>(`/v1/agents?limit=${SHOWN}`);
    list = body && { names: body.data.map((agent) => `🤖 ${agent.name}`), total: body.totalCount ?? body.data.length };
  } else {
    const data = await novuApi<{ workflows: WorkflowData[]; totalCount?: number }>(`/v2/workflows?limit=${SHOWN}`);
    list = data && {
      names: data.workflows.map((workflow) => `⚡ ${workflow.name}  ·  ${workflow.steps.length} steps`),
      total: data.totalCount ?? data.workflows.length,
    };
  }
  if (!list) return null;

  const shown = list.names.slice(0, SHOWN).map((name) => clip(name, 200));
  const more = list.total - shown.length;

  return {
    color: NOVU_PINK,
    blocks: [
      headline(url.href, kind === 'agents' ? '🤖 Agents' : '⚡ Workflows', `*${list.total}* in this environment`),
      {
        type: 'section',
        text: { type: 'mrkdwn', text: `${shown.join('\n')}${more > 0 ? `\n_and ${more} more_` : ''}` || '_None yet_' },
      },
      context(kind === 'agents' ? 'Agents' : 'Workflows'),
      buttons({ text: `Open ${kind}`, url: `${base}/${kind}`, primary: true }),
    ],
  };
}

function genericUnfurl(url: URL): SlackUnfurl {
  return {
    color: NOVU_PINK,
    blocks: [
      headline(url.href, 'Novu Dashboard', `\`${url.pathname}\``),
      context('Dashboard'),
      buttons({ text: 'Open in Novu', url: url.href, primary: true }),
    ],
  };
}

/** The richest card the link's path allows, falling back to a plain Novu card when the API can't say more. */
/** `detailed: false` always returns the plain card, which shows nothing but the link's path. */
export async function buildNovuLinkUnfurl(link: string, { detailed }: { detailed: boolean }): Promise<SlackUnfurl> {
  const url = new URL(link);
  if (!detailed) return genericUnfurl(url);
  const [envSegment, environmentSlug, section, id] = url.pathname.split('/').filter(Boolean);

  // The API answers only for the key's own environment: a link to another one, or to none, gets the plain card, so a
  // production link never shows development data.
  if (envSegment !== 'env' || !environmentSlug || environmentSlug !== (await environmentSlugOfKey())) {
    return genericUnfurl(url);
  }

  const base = `${url.origin}/env/${environmentSlug}`;
  let unfurl: SlackUnfurl | null = null;
  if (section === 'agents' && id) unfurl = await agentUnfurl(url, base, id);
  else if (section === 'workflows' && id) unfurl = await workflowUnfurl(url, base, id);
  else if (section === 'agents' || section === 'workflows') unfurl = await listUnfurl(url, base, section);

  return unfurl ?? genericUnfurl(url);
}

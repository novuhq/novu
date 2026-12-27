import { Actions, type AgentHumanResponse, type AgentMessageContext, agent, Button, Card } from '@novu/framework';
import * as features from './features';
import { buildNovuLinkUnfurl } from './novu-link-unfurl';

const HELP = [
  'Custom-code agent (plain `agent()`, no model). Message me with one of:',
  '- `card` — a card with a table, a chart, a button and a select',
  '- `remember <note>` / `recall` — conversation metadata',
  '- `history` — the conversation so far, from `ctx.history`',
  '- attach a file — I reply with its name',
  '- `notify <name>` — triggers `all-channels-workflow` for you',
  '- `done` — resolves the conversation (`onResolve` then triggers a follow-up notification)',
  '- `progress` — a typing indicator, then a reply that gets edited',
  '- `delete` — a reply that deletes itself',
  '- `file` — a reply with a CSV file',
  '- `quote <text>` — a reply quoting your message',
  '- `react` — a 👍 on your message',
  '- `emit` — a custom `progress` event for the client app',
  '- `approve` / `multi-approve` — `ctx.approve(...)`, the second one to `NEXT_PUBLIC_HITL_SENT_TO`',
  '- `custom-approve` / `custom-chrome-approve` — `ctx.approve({ render })` / `ctx.approve({ card })`',
  '- `ask` / `choose` / `tell` — `ctx.ask(...)` / `ctx.choose(...)` / `ctx.tell(...)`',
  '- `weather <city>` — a `get_weather` tool call gated by `ctx.toolApproval`',
  '- `watch` — in a Slack channel, without a mention: I follow the thread (needs `message.channels` under Platform events)',
  '- `unwatch` — I go back to answering only when mentioned in this thread',
].join('\n');

const DEPLOY_QUESTION = 'Deploy v2.4.1 to production?';

// Without it, the approval goes to the subscriber who asked.
const HITL_RECIPIENTS = (process.env.NEXT_PUBLIC_HITL_SENT_TO ?? '')
  .split(',')
  .map((id) => id.trim())
  .filter((id) => id.length > 0);

// HITL lives here only: plain `agent()` handles the answer itself in onAction/onMessage.
function approve(ctx: AgentMessageContext, to?: string[]) {
  ctx.approve(DEPLOY_QUESTION, to ? { to } : undefined);

  return 'Sent an approval card. Approve or deny it to continue.';
}

function approveWithCustomCard(ctx: AgentMessageContext) {
  ctx.approve({
    render: ({ actionIds }) =>
      Card({
        title: DEPLOY_QUESTION,
        subtitle: 'From Deployment Agent',
        children: [
          Actions([
            Button({ label: 'Yes', id: actionIds.approve, actionType: 'action', style: 'primary' }),
            Button({ label: 'No', id: actionIds.deny, actionType: 'action' }),
          ]),
        ],
      }),
  });

  return 'Sent a custom approval card. Approve or deny it to continue.';
}

function approveWithCustomChrome(ctx: AgentMessageContext) {
  ctx.approve({
    card: {
      title: DEPLOY_QUESTION,
      subtitle: 'From Deployment Agent',
      body: 'This is a custom chrome approval card.',
      approveLabel: 'Yes',
      denyLabel: 'No',
    },
  });

  return 'Sent a custom chrome approval card. Approve or deny it to continue.';
}

function formatHumanResponse(response: AgentHumanResponse) {
  if (response.expired) return `That ${response.kind} request expired before I got an answer.`;
  const detail = response.text ?? response.optionId;

  return detail
    ? `Got it — ${response.kind} is **${response.status}** (${detail}).`
    : `Got it — ${response.kind} is **${response.status}**.`;
}

/** Every feature behind a typed command, so it behaves the same on every run. */
export const customCodeAgent = agent('custom-code-agent', {
  ...features.channelHandlers,
  onMessage: async (message, ctx) => {
    if (ctx.humanResponse) return formatHumanResponse(ctx.humanResponse);
    if (message.attachments?.length) {
      return `Got ${message.attachments.map((file) => file.name ?? file.type).join(', ')}`;
    }

    const [command = '', ...rest] = message.text.trim().split(/\s+/);
    const arg = rest.join(' ');
    switch (command.toLowerCase()) {
      case 'card':
        await features.showCard(ctx);

        return;
      case 'remember':
        return features.remember(ctx, arg);
      case 'recall':
        return features.recall(ctx);
      case 'history':
        return features.history(ctx);
      case 'notify':
        return features.notify(ctx, arg);
      case 'done':
        return features.resolve(ctx);
      case 'progress':
        await features.showProgress(ctx);

        return;
      case 'delete':
        await features.replyThenDelete(ctx);

        return;
      case 'file':
        await features.sendFile(ctx);

        return;
      case 'quote':
        await features.quote(ctx, message);

        return;
      case 'react':
        return features.react(ctx, message);
      case 'emit':
        return features.emitProgress(ctx);
      case 'approve':
        return approve(ctx);
      case 'multi-approve':
        return approve(ctx, HITL_RECIPIENTS.length > 0 ? HITL_RECIPIENTS : undefined);
      case 'custom-approve':
        return approveWithCustomCard(ctx);
      case 'custom-chrome-approve':
        return approveWithCustomChrome(ctx);
      case 'ask':
        ctx.ask('What environment should we deploy to?');

        return 'Asked a question. Reply in this thread.';
      case 'choose':
        ctx.choose('Which region should we deploy to?', ['us-east', 'eu-west', 'ap-south']);

        return 'Sent a card with options. Pick one to continue.';
      case 'tell':
        ctx.tell('Deploy finished. v2.4.1 is live.');

        return 'Posted a one-way notice. Nothing to wait on.';
      case 'weather':
        return ctx.toolApproval.request({ id: `weather-${Date.now()}`, name: 'get_weather', input: { city: arg || 'Berlin' } });
      case 'watch':
        return 'Watching this thread. No need to mention me. Say `unwatch` to stop.';
      case 'unwatch':
        ctx.unsubscribe();

        return 'Stopped watching. Mention me when you need me.';
      default:
        return HELP;
    }
  },
  onAction: (action, ctx) =>
    ctx.humanResponse ? formatHumanResponse(ctx.humanResponse) : features.describeAction(action),
  onToolApproval: ({ toolCall, approved }) =>
    approved ? features.weather(String((toolCall.input as { city?: string }).city)) : `Skipped ${toolCall.name}`,
  // Platform events Novu doesn't handle, when the integration forwards them (e.g. Slack `link_shared`).
  onPlatformEvent: async (platform, event, ctx) => {
    console.log(`[platform-event] ${platform} ${event.type} ${event.id}`);
    if (platform !== 'slack') return;

    // A channel message that doesn't mention the agent. After `subscribe()`, `onMessage` runs for this same message.
    if (event.is('message')) {
      if (/^watch\b/i.test(event.payload.text?.trim() ?? '')) await ctx.subscribe();

      return;
    }

    if (!event.is('link_shared')) return;

    const { channel, message_ts, unfurl_id, source, links } = event.payload;
    const target = unfurl_id && source ? { unfurl_id, source } : { channel, ts: message_ts };
    console.log(`[platform-event] shared by subscriber ${event.subscriberId ?? '(none linked)'}`);
    // A card per link, built from what the Novu API knows about the agent, workflow or list it points to.
    const unfurls = Object.fromEntries(
      await Promise.all(links.map(async (link) => [link.url, await buildNovuLinkUnfurl(link.url)] as const))
    );
    const result = await ctx.platformApi.call('chat.unfurl', { ...target, unfurls });
    console.log(`[platform-event] chat.unfurl -> ${JSON.stringify(result)}`);
  },
});

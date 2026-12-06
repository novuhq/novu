# Platform events and the platform API proxy

Status: v1 (Slack) implemented behind `IS_AGENT_PLATFORM_EVENTS_ENABLED`.

## Problem

Customers want to react to platform features Novu does not model, for example Slack link unfurling (`link_shared` →
`chat.unfurl`). The Chat SDK drops every event type its adapters do not know, and it has no API for producing unfurls.
The bot token lives in Novu, so even a customer who saw the event could not answer it.

## Shape

Two halves, both generic:

1. **Events in.** Platform events Novu does not handle are forwarded to the bridge as `onPlatformEvent`.
2. **Calls out.** The bridge calls the platform's own API through Novu, and Novu adds the credentials.

```ts
agent('support', {
  onMessage: …,
  onPlatformEvent: async (platform, event, ctx) => {
    if (platform === 'slack' && event.is('link_shared')) {
      const { channel, message_ts, links } = event.payload;
      await ctx.platformApi.call('chat.unfurl', {
        channel,
        ts: message_ts,
        unfurls: Object.fromEntries(links.map((link) => [link.url, { blocks: renderPreview(link.url) }])),
      });
    }
  },
});
```

`platform` comes first so a handler always knows which platform called it; the argument tuple is a discriminated union,
so checking `platform` narrows `event`.

## Decisions

| # | Decision |
|---|---|
| 1 | One handler, `onPlatformEvent(platform, event, ctx)`. |
| 2 | Platform events are conversation-less. `ctx` is thin: `platform`, `integrationIdentifier`, `agentId`, `platformApi`. No history, no `reply`. The event carries `subscriberId`: the subscriber linked to the platform user who caused it (resolved after the ack, one indexed lookup per forwarded event), or `null`. |
| 3 | Opt-in allowlist per agent integration: `AgentIntegration.platformEvents.forward: string[]` (`'*'` allowed, alone). Set with `PATCH /v1/agents/:identifier/integrations/:agentIntegrationId`, edited on the integration's details page. Read from `ResolvedAgentConfig`, so no extra database read on the webhook path. |
| 4 | `ctx.platformApi.request({ method, path, query, body })` for every platform, `ctx.platformApi.call(method, args)` for method-style platforms (Slack). Both go through `POST /v1/agents/:identifier/integrations/:integrationIdentifier/platform-api`. |
| 5 | The proxy is our own `fetch` with one strategy per platform (`baseUrl` + `authorize`), not the Chat SDK clients: their raw clients differ per adapter and need a webhook request context. The platform's status and body come back unchanged. |
| 6 | Delivery: ack the platform first, deliver to the bridge in the background, once. Duplicates dropped on the platform's event id (cache `SET NX`, 10 minutes). No retries, no ordering. Platforms that need a synchronous answer (Teams invokes) are out of scope. |
| 7 | Envelope `{ id, type, payload, workspaceId?, integrationIdentifier, receivedAt }`. `type` is the platform's own name and is what the allowlist matches. No `raw` in v1. |
| 8 | Slack interactions Novu does not handle (unfurl `block_actions`, `shortcut`, `message_action`, `view_submission`, `view_closed`, slash commands) use the same path. |
| 9 | Proxy guardrails: secret-key auth scoped to the environment, per-platform blocklist, 1 MB request / 5 MB response, 10 s timeout, response headers allowlisted, audit log of method/path/status/latency without bodies. |
| 10 | Only integrations on the customer's own app: not keyless, Human relay or managed agents. |
| 11 | Behind `IS_AGENT_PLATFORM_EVENTS_ENABLED`, all editions, no plan gating. |

## Slack mapping (v1)

| Inbound | `type` | `payload` | `id` | `workspaceId` |
|---|---|---|---|---|
| Events API `event_callback` | `event.type` | `event` | `event_id` | `team_id` |
| Interactive payload | `payload.type` | `payload` | `trigger_id`, else `action_ts` / `view.id` | `team.id` |
| Slash command | `slash_command` | form fields | `trigger_id` | `team_id` |

Never forwarded, because Novu turns them into agent events: `message`, `app_mention`, `reaction_added`,
`reaction_removed`, `app_home_opened`, `app_uninstalled`, `assistant_thread_*`, `agent_session_*`,
`app_context_changed`, `url_verification`. `block_actions` is forwarded only from an app unfurl
(`container.is_app_unfurl`) or a modal (`container.type === 'view'`); buttons on Novu's own messages keep going to
`onAction`.

Slack proxy: base `https://slack.com/api` (`SLACK_API_URL` overrides it, as for the Chat SDK adapter), bot token for the event's workspace
(`AgentConfigResolver.resolveSlackBotToken`). Blocked: `apps.uninstall`, `auth.revoke`, `oauth.*`, `admin.*`,
`apps.manifest.*`, `apps.connections.*`.

## Customer setup (Slack)

1. Bring your own Slack app (connected to the agent with its own credentials).
2. In the Slack app: subscribe to the bot events you want (`link_shared`), add the scopes they need (`links:read`,
   `links:write`), and register your domains under **App unfurl domains**.
3. In Novu: open the agent's Slack integration and add the event types under **Platform events**.
4. Install (or reinstall) the app from Novu. The install asks for the agent scopes plus the ones a forwarded event
   needs (`AGENT_PLATFORM_EVENT_SCOPES`: `link_shared` adds `links:read` and `links:write`); Slack sends `link_shared`
   only to an install that granted `links:read`. Forwarding `*` adds none.
5. Implement `onPlatformEvent` in the bridge.

## Later

Teams, Telegram and WhatsApp strategies and envelope mappings; `raw` as an opt-in; typed sugar such as
`ctx.unfurl(url, card)`; managed-runtime agents.

## Touch points to call out in PRs

- MongoDB model change: new optional `AgentIntegration.platformEvents` (no migration).
- New public route `POST /v1/agents/:identifier/integrations/:integrationIdentifier/platform-api` (secret key,
  `AGENT_WRITE`, environment-scoped).
- Secrets: bot tokens never leave Novu; proxy bodies are never logged.
- Hot path: the webhook path reads only the already-loaded config; the flag is read only when an allowlist is set. A forwarded event adds one indexed channel-endpoint read to resolve `subscriberId`, after the ack.

/**
 * What the Author leak test (`author-leak-check.e2e-ee.ts`) sends to the routes it calls, and the routes it can't call.
 * Keys are `METHOD /path` exactly as the router mounts them, such as `POST /v2/subscribers/:subscriberId/credentials`.
 */

/**
 * A request for one route. A string value `:name`, anywhere in it, stands for the seeded value `name`: a path
 * parameter's, such as `:workflowId`, or one of the extra values the seed names, such as `:workflowIdentifier`.
 */
export type LeakCheckRequest = {
  /**
   * Path parameters that take another seeded value on this route, for a route that would otherwise delete what an
   * earlier one needs, such as `{ subscriberId: ':contactId' }`.
   */
  params?: Record<string, string>;
  body?: object;
  query?: Record<string, string>;
};

/**
 * Sample requests: for each write route that can reach customer data and isn't marked `@SensitiveResource`, a request
 * the route accepts from an Author, so the test sees what it answers on success. A GET route needs one only when it
 * refuses a request without query parameters.
 */
export const LEAK_CHECK_REQUESTS: Record<string, LeakCheckRequest> = {
  // Reads that need a query.
  'GET /v1/activity/charts': { query: { 'reportType[]': 'delivery-trend' } },
  'GET /v1/execution-details': { query: { notificationId: ':notificationId', subscriberId: ':subscriberId' } },
  'GET /v2/subscribers/:subscriberId/notifications/count': { query: { filters: '[{"read":false}]' } },
  'GET /v1/agents/:identifier/mcp-servers/:mcpId/connection': { query: { subscriberId: ':subscriberId' } },

  // Events.
  'POST /v1/events/trigger': { body: { name: ':workflowIdentifier', to: ':subscriberId', payload: {} } },
  'POST /v1/events/trigger/bulk': { body: { events: [{ name: ':workflowIdentifier', to: ':subscriberId' }] } },
  'POST /v1/events/trigger/broadcast': { body: { name: ':workflowIdentifier', payload: {} } },

  // Workflows and layouts.
  'POST /v2/workflows': {
    body: {
      name: 'Leak check copy',
      workflowId: 'leak-check-copy',
      steps: [{ name: 'In-App Step', type: 'in_app', controlValues: { body: 'Hello' } }],
    },
  },
  'PUT /v2/workflows/:workflowId': {
    body: { name: 'Leak check', steps: [{ name: 'In-App Step', type: 'in_app', controlValues: { body: 'Hello' } }] },
  },
  'POST /v2/workflows/:workflowId/duplicate': { body: { name: 'Leak check duplicate' } },
  'POST /v2/layouts': { body: { layoutId: 'leak-check-layout', name: 'Leak check' } },
  'POST /v2/layouts/:layoutId/duplicate': { body: { name: 'Leak check copy' } },
  'PUT /v2/layouts/:layoutId': { body: { name: 'Leak check' } },

  // Subscribers.
  // The seeded subscriber again, so the create fails as a duplicate: its error is checked for customer values.
  'POST /v2/subscribers': {
    body: { subscriberId: ':subscriberId', email: 'duplicate@leak-check.dev' },
    query: { failIfExists: 'true' },
  },
  'PATCH /v2/subscribers/:subscriberId/preferences/bulk': {
    body: { preferences: [{ workflowId: ':workflowId', channels: { in_app: true } }] },
  },
  // Another subscriber than the one DELETE /v2/subscribers/:subscriberId deletes.
  'DELETE /v1/human/contacts/:subscriberId': { params: { subscriberId: ':contactId' } },
  // Another subscriber's, so the seeded message is left for DELETE .../notifications/:notificationId.
  'POST /v2/subscribers/:subscriberId/notifications/delete': { params: { subscriberId: ':contactId' } },
  // A subscriber's inbox notification is a message.
  'DELETE /v2/subscribers/:subscriberId/notifications/:notificationId': { params: { notificationId: ':messageId' } },

  // Integrations and agents.
  'POST /v1/integrations/chat/oauth': {
    body: { integrationIdentifier: ':integrationIdentifier', subscriberId: ':subscriberId' },
  },
  'POST /v1/integrations/channel-connections/oauth': {
    body: { integrationIdentifier: ':integrationIdentifier', subscriberId: ':subscriberId' },
  },
  'POST /v1/integrations/channel-endpoints/oauth': {
    body: { integrationIdentifier: ':integrationIdentifier', subscriberId: ':subscriberId' },
  },
  // Deleting the Slack integration would delete the seeded channel connection and endpoint first.
  'DELETE /v1/integrations/:integrationId': { params: { integrationId: ':spareIntegrationId' } },
  'POST /v1/agent-setup/progress': { body: { step: 'signed-in' } },
  'PUT /v1/agents/:identifier/mcp-servers': { body: { mcpIds: [] } },

  // The human relay (Agent Inbox).
  'POST /v1/human/setup': { body: { subscriberId: ':subscriberId' } },
  'POST /v1/human/invites': { body: { subscriberId: ':subscriberId' } },
  'POST /v1/human/agent/test-email': { body: { email: 'operator@leak-check.dev' } },
  'PUT /v1/human/operator/default-channel': { body: { via: 'slack' } },
  'PATCH /v1/human/agent': { body: { name: 'Leak check relay' } },
  'POST /v1/human/listen/lease': {
    body: { computerId: 'leak-check-computer-0001', computerName: 'Leak check', host: 'claude-code' },
  },
  'POST /v1/human/listen/lease/release': { body: { computerId: 'leak-check-computer-0001', host: 'claude-code' } },
};

/**
 * Routes the test doesn't call, each with the reason. A route that leaks and can't be fixed yet goes in `KNOWN_LEAKS`
 * (`controller-scan.ts`) with its ticket, not here.
 */
export const LEAK_CHECK_SKIPS: Record<string, string> = {
  // Called by a provider, with its signature or a code only it issues.
  'POST /v1/integrations/:integrationIdentifier/:environmentId/webhook': 'Telegram’s webhook, signed with its secret',
  'POST /v2/inbound-webhooks/delivery-providers/:environmentId/:integrationId':
    'delivery providers’ webhooks, in each provider’s own format and signature',
  'POST /v1/partner-integrations/vercel/webhook': 'Vercel’s webhook, signed with the integration secret',
  'POST /v1/agents/events': 'the managed agent runtime’s webhook, signed by the runtime provider',
  'GET /v1/integrations/chat/oauth/callback': 'the chat provider’s OAuth callback, with its code and a signed state',
  'GET /v1/agents/mcp/oauth/callback': 'the MCP server’s OAuth callback, with its code and a signed state',
  'GET /v1/agents/mcp/provider-managed/redirect':
    'the runtime provider’s redirect after an MCP login, with a signed state',
  'GET /v1/subscribers/:subscriberId/credentials/:providerId/oauth/callback':
    'the chat provider’s OAuth callback, with its code',

  // Public pages that a one-time token from a setup link authorizes.
  'POST /v1/integrations/mobile-configure': 'the mobile setup page, authorized by a one-time token from its link',
  'POST /v1/agents/public/slack/setup': 'the Slack setup page, authorized by a one-time token and a Slack config token',

  // Send a real message through a provider.
  'POST /v1/integrations/test-message': 'sends a test message through the provider',
  'POST /v1/integrations/:integrationId/test-message': 'sends a test message through the provider',
  'POST /v1/integrations/:integrationId/slack-test-message': 'sends a test message to a Slack workspace',
  'POST /v1/agents/:identifier/welcome-message': 'sends the agent’s welcome message through the chat provider',
  'POST /v1/agents/:identifier/integrations/:integrationIdentifier/whatsapp/test-template':
    'sends a WhatsApp template through the provider',
  'POST /v1/agents/:identifier/integrations/:integrationIdentifier/sendblue/test-message':
    'sends an iMessage through Sendblue',
  'POST /v1/agents/:identifier/integrations/:integrationIdentifier/photon/test-message':
    'sends an iMessage through Photon',
  'POST /v1/agents/:identifier/integrations/:integrationIdentifier/platform-api':
    'calls Slack’s own API; agent-integrations-hidden.e2e-ee.ts checks that an Author is refused before that',
  'POST /v1/agents/:identifier/integrations/:integrationIdentifier/thread-subscriptions':
    'reads the message from Slack’s own API',
  'POST /v1/human/listen/typing': 'shows a typing indicator through the chat platform’s API',

  // Stream or wait, so no answer comes back in time.
  'POST /v2/ai/chat-stream': 'streams the LLM’s answer',
  'GET /v1/human/listen/messages': 'a long poll that waits for the next message',

  // Need a service the test doesn't run.
  'GET /v1/billing/subscription': 'reads the subscription from Stripe',
  'POST /v1/events/test/email': 'reads the organization from Clerk, then sends the email through the provider',
  'POST /v1/human/verifications':
    'sends a verification email from the relay’s email channel, which needs a mail domain',
  'POST /v1/human/operator/email':
    'sends a confirmation email from the relay’s email channel, which needs a mail domain',
  'POST /v1/integrations/channel-endpoints/link':
    'issues a Telegram deep link, which reads the bot from Telegram’s API',
  'POST /v2/ai/revert-message': 'reverts a Copilot chat message, and only the LLM stream writes a chat',
  'POST /v1/agents/:identifier/migrate-runtime': 'migrates a managed-runtime agent, which needs the runtime provider',
  'POST /v1/agents/:identifier/mcp-servers/:mcpId/oauth/url':
    'needs an MCP server enabled on a managed-runtime agent, which needs the runtime provider',
  'POST /v1/agents/:identifier/mcp-servers/:mcpId/provider-vault':
    'needs a provider-managed MCP server on a managed-runtime agent, which needs the runtime provider',
  'POST /v1/bridge/sync': 'fetches the workflows from the bridge URL it’s given',
  'POST /v1/bridge/novu': '`@novu/framework`’s bridge for Novu’s own workflows, called by the worker',

  // The Agent Inbox dashboard's server calls these with AGENT_INBOX_DASHBOARD_API_SECRET; without it they answer 404.
  'POST /v1/human/accounts': 'called by the Agent Inbox dashboard’s server only',
  'POST /v1/human/accounts/claim': 'called by the Agent Inbox dashboard’s server only',
  'POST /v1/human/accounts/cli-login': 'called by the Agent Inbox dashboard’s server only',
  'DELETE /v1/human/accounts/:humanUserId': 'called by the Agent Inbox dashboard’s server only',

  // Upload or serve a picture.
  'PUT /v1/human/agent/picture': 'takes the picture as a multipart upload',
  'GET /v1/human/agent-pictures/:environmentId/:agentId/:version':
    'serves an uploaded picture, which the seed has none of',
};

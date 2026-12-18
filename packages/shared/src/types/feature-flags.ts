/**
 * The required format for a boolean flag key.
 */

export type BooleanFlagKey = `IS_${Uppercase<string>}_ENABLED` | `IS_${Uppercase<string>}_DISABLED`;
export type NumericFlagKey = `${Uppercase<string>}_NUMBER`;

export type FlagKey = BooleanFlagKey | NumericFlagKey;

export type FlagType<T> = T extends BooleanFlagKey ? boolean : T extends NumericFlagKey ? number : never;

/**
 * Helper function to test that enum keys and values match correct format.
 *
 * It is not possible as of Typescript 5.2 to declare a type for an enum key or value in-line.
 * Therefore, we must test the enum via a helper function that abstracts the enum to an object.
 *
 * If the test fails, you should review your `enum` to verify that both the
 * keys and values match the format specified by the `FlagKey` template literal type.
 * ref: https://stackoverflow.com/a/58181315
 *
 * @param testEnum - the Enum to type check
 */
export function testFlagEnumValidity<TEnum extends IFlags, IFlags = Record<FlagKey, FlagKey>>(
  _: TEnum & Record<Exclude<keyof TEnum, keyof IFlags>, ['Key must follow `FlagKey` format']>
) {}

export enum FeatureFlagsKeysEnum {
  // Boolean flags
  IS_API_IDEMPOTENCY_ENABLED = 'IS_API_IDEMPOTENCY_ENABLED',
  IS_API_RATE_LIMITING_DRY_RUN_ENABLED = 'IS_API_RATE_LIMITING_DRY_RUN_ENABLED',
  IS_API_RATE_LIMITING_KEYLESS_DRY_RUN_ENABLED = 'IS_API_RATE_LIMITING_KEYLESS_DRY_RUN_ENABLED',
  IS_API_RATE_LIMITING_ENABLED = 'IS_API_RATE_LIMITING_ENABLED',
  IS_CLOUDFLARE_SOCKETS_ENABLED = 'IS_CLOUDFLARE_SOCKETS_ENABLED',
  IS_LEGACY_WS_SERVICE_DISABLED = 'IS_LEGACY_WS_SERVICE_DISABLED',
  IS_EMAIL_INLINE_CSS_DISABLED = 'IS_EMAIL_INLINE_CSS_DISABLED',
  /**
   * Organization-scoped, read by `CompileTemplate` (every Handlebars render) for dashboard previews and test emails
   * (`/v1/content-templates/preview/*`, `/v1/events/test/email`): refuses to render. Default off. On Novu Cloud
   * it serves `true` to every organization; an organization can be exempted with an individual target.
   */
  IS_V1_CONTENT_TEMPLATES_PREVIEW_DISABLED = 'IS_V1_CONTENT_TEMPLATES_PREVIEW_DISABLED',
  /**
   * Organization-scoped, read by `CompileTemplate` (every Handlebars render) during workflow execution: v1 message
   * content, step and integration conditions, variants and inbound reply-callback URLs. A v1 channel step fails;
   * a condition with a templated value fails (literal values still match). Default off. The organization context
   * carries `createdAt` (derived from the organization's ObjectId, no database read), so a LaunchDarkly rule on
   * `organization.createdAt` after a cutoff date turns Handlebars off for organizations created after it.
   */
  IS_V1_CONTENT_TEMPLATES_RUNTIME_DISABLED = 'IS_V1_CONTENT_TEMPLATES_RUNTIME_DISABLED',
  IS_EVENT_QUOTA_THROTTLER_ENABLED = 'IS_EVENT_QUOTA_THROTTLER_ENABLED',
  IS_NEW_MESSAGES_API_RESPONSE_ENABLED = 'IS_NEW_MESSAGES_API_RESPONSE_ENABLED',
  IS_USAGE_ALERTS_ENABLED = 'IS_USAGE_ALERTS_ENABLED',
  /** Stops the usage-alerts cron before it reads usage. Default off, so the cron runs. */
  IS_USAGE_ALERTS_CRON_DISABLED = 'IS_USAGE_ALERTS_CRON_DISABLED',
  /** Global: the usage-alerts cron evaluates and logs every alert it would send, but sends none and writes no alert claims. */
  IS_USAGE_ALERTS_DRY_RUN_ENABLED = 'IS_USAGE_ALERTS_DRY_RUN_ENABLED',
  /**
   * Organization-scoped: workflow-run usage limits (on-demand limit, pause at limit, alert settings) in the
   * dashboard and `/billing/usage-limits`, paid-tier enforcement at the limit, and the usage-alerts cron honoring
   * those settings.
   */
  IS_WORKFLOW_RUN_USAGE_LIMITS_ENABLED = 'IS_WORKFLOW_RUN_USAGE_LIMITS_ENABLED',
  /**
   * Organization-scoped, read only when subscriber-process jobs are enqueued (`TriggerBase`): moves the usage
   * counter increment from enqueue to workflow-run creation (`CreateNotificationJobs`), matching what ClickHouse
   * counts. Transitional (NV-8853): remove with the enqueue-time increment and the job stamp once on for all
   * organizations and the subscriber-process queue has drained.
   */
  IS_USAGE_COUNTER_WORKER_INCREMENT_ENABLED = 'IS_USAGE_COUNTER_WORKER_INCREMENT_ENABLED',
  IS_USE_MERGED_DIGEST_ID_ENABLED = 'IS_USE_MERGED_DIGEST_ID_ENABLED',
  IS_V2_ENABLED = 'IS_V2_ENABLED',

  IS_WORKFLOW_NODE_PREVIEW_ENABLED = 'IS_WORKFLOW_NODE_PREVIEW_ENABLED',
  IS_WEBHOOKS_MANAGEMENT_ENABLED = 'IS_WEBHOOKS_MANAGEMENT_ENABLED',
  /**
   * Organization-scoped, read by the legacy webhook service (`apps/webhook`): verifies the provider signature
   * (`handler.verifySignature`) before processing email/SMS delivery callbacks. On by default; set it to `false`
   * for an organization (or the `IS_LEGACY_WEBHOOK_SIGNATURE_VERIFICATION_ENABLED=false` env var when self-hosted
   * without LaunchDarkly) to skip verification.
   */
  IS_LEGACY_WEBHOOK_SIGNATURE_VERIFICATION_ENABLED = 'IS_LEGACY_WEBHOOK_SIGNATURE_VERIFICATION_ENABLED',
  IS_KEYLESS_ENVIRONMENT_CREATION_ENABLED = 'IS_KEYLESS_ENVIRONMENT_CREATION_ENABLED',
  /** Dashboard "Local" pseudo-environment for previewing workflows from a local bridge (replaces the legacy local studio). */
  IS_LOCAL_ENVIRONMENT_ENABLED = 'IS_LOCAL_ENVIRONMENT_ENABLED',
  /**
   * Rich Chat: gates the block editor in the dashboard, Maily→card compilation in the API renderer,
   * and native card delivery in the worker.
   */
  IS_CHAT_BLOCK_EDITOR_ENABLED = 'IS_CHAT_BLOCK_EDITOR_ENABLED',
  IS_KEYLESS_AGENT_AI_ENABLED = 'IS_KEYLESS_AGENT_AI_ENABLED',
  /** When enabled, API-key auth on GET /v1/environments returns decrypted apiKeys for every environment in the org (pre-NV-7641 opt-in behavior). */
  IS_LIST_ENVIRONMENTS_API_KEYS_ENABLED = 'IS_LIST_ENVIRONMENTS_API_KEYS_ENABLED',
  IS_TEST_PROVIDER_LIMITS_ENABLED = 'IS_TEST_PROVIDER_LIMITS_ENABLED',
  IS_2025_Q1_LEGACY_TIERING_MIGRATION = 'IS_2025_Q1_LEGACY_TIERING_MIGRATION',
  IS_SUBSCRIBER_ID_VALIDATION_DRY_RUN_ENABLED = 'IS_SUBSCRIBER_ID_VALIDATION_DRY_RUN_ENABLED',
  IS_TOPIC_KEYS_VALIDATION_DRY_RUN_ENABLED = 'IS_TOPIC_KEYS_VALIDATION_DRY_RUN_ENABLED',
  IS_RBAC_ENABLED = 'IS_RBAC_ENABLED',
  IS_HTTP_LOGS_PAGE_ENABLED = 'IS_HTTP_LOGS_PAGE_ENABLED',
  IS_INBOUND_LOGS_ENABLED = 'IS_INBOUND_LOGS_ENABLED',
  IS_TRACE_LOGS_ENABLED = 'IS_TRACE_LOGS_ENABLED',
  IS_TRACE_LOGS_READ_ENABLED = 'IS_TRACE_LOGS_READ_ENABLED',
  IS_INBOUND_WEBHOOKS_ENABLED = 'IS_INBOUND_WEBHOOKS_ENABLED',
  IS_INBOUND_WEBHOOK_ATTACHMENT_URLS_ENABLED = 'IS_INBOUND_WEBHOOK_ATTACHMENT_URLS_ENABLED',
  IS_INBOUND_WEBHOOKS_CONFIGURATION_ENABLED = 'IS_INBOUND_WEBHOOKS_CONFIGURATION_ENABLED',
  /** Per-environment write of every job status change to ClickHouse `step_runs_v2`. Cloud only, default false. */
  IS_STEP_RUNS_V2_WRITE_ENABLED = 'IS_STEP_RUNS_V2_WRITE_ENABLED',
  /**
   * Per-environment read of `GET /v1/notifications` and `GET /v1/notifications/:id` without the jobs
   * collection: notifications from Mongo, steps from ClickHouse `step_runs_v2`, execution details and digest
   * events from traces. Needs IS_STEP_RUNS_V2_WRITE_ENABLED on for the runs it reads. Default false.
   */
  IS_ACTIVITY_STEP_RUNS_V2_READ_ENABLED = 'IS_ACTIVITY_STEP_RUNS_V2_READ_ENABLED',
  /**
   * Stops reading a job after its workflow run has finished, so finished jobs can later expire from Mongo:
   * the transactionId uniqueness check reads notifications, reply-to inbound email resolves from the email
   * message, snooze builds its unsnooze job from the message and notification, and delivery lifecycle updates
   * with a provided status skip the jobs read. Default false.
   */
  IS_FINISHED_JOB_READS_DISABLED = 'IS_FINISHED_JOB_READS_DISABLED',
  IS_WORKFLOW_RUN_TRACES_WRITE_ENABLED = 'IS_WORKFLOW_RUN_TRACES_WRITE_ENABLED',
  IS_DELIVERY_LIFECYCLE_TRANSITION_ENABLED = 'IS_DELIVERY_LIFECYCLE_TRANSITION_ENABLED',
  IS_EXECUTION_DETAILS_CLICKHOUSE_ONLY_ENABLED = 'IS_EXECUTION_DETAILS_CLICKHOUSE_ONLY_ENABLED',
  IS_GET_PREFERENCES_DISABLED = 'IS_GET_PREFERENCES_DISABLED',
  IS_REGION_SELECTOR_ENABLED = 'IS_REGION_SELECTOR_ENABLED',
  IS_PUSH_UNREAD_COUNT_ENABLED = 'IS_PUSH_UNREAD_COUNT_ENABLED',
  IS_ANALYTICS_WORKFLOW_FILTER_ENABLED = 'IS_ANALYTICS_WORKFLOW_FILTER_ENABLED',
  IS_CONTEXTUAL_HELP_DRAWER_ENABLED = 'IS_CONTEXTUAL_HELP_DRAWER_ENABLED',
  IS_SUBSCRIPTION_PREFERENCES_ENABLED = 'IS_SUBSCRIPTION_PREFERENCES_ENABLED',
  IS_LRU_CACHE_ENABLED = 'IS_LRU_CACHE_ENABLED',
  IS_CONTEXT_PREFERENCES_ENABLED = 'IS_CONTEXT_PREFERENCES_ENABLED',
  /** When true, integration lookup may match across environments in the same organization (opt-in for regressed customers). Default is false (environment-scoped). */
  IS_CROSS_ENVIRONMENT_INTEGRATION_ENABLED = 'IS_CROSS_ENVIRONMENT_INTEGRATION_ENABLED',
  IS_PREFERENCE_FETCH_OPTIMIZATION_ENABLED = 'IS_PREFERENCE_FETCH_OPTIMIZATION_ENABLED',
  /** Platform-wide billing usage (Stripe usage records) source. Keep off until shadow mode proves parity. */
  IS_BILLING_USAGE_CLICKHOUSE_ENABLED = 'IS_BILLING_USAGE_CLICKHOUSE_ENABLED',
  /** Organization-scoped usage source for the event quota check and dashboard subscription usage. */
  IS_BILLING_QUOTA_CLICKHOUSE_ENABLED = 'IS_BILLING_QUOTA_CLICKHOUSE_ENABLED',
  IS_BILLING_USAGE_CLICKHOUSE_SHADOW_ENABLED = 'IS_BILLING_USAGE_CLICKHOUSE_SHADOW_ENABLED',
  IS_BILLING_USAGE_DETAILED_DIAGNOSTICS_ENABLED = 'IS_BILLING_USAGE_DETAILED_DIAGNOSTICS_ENABLED',
  IS_AI_WORKFLOW_GENERATION_ENABLED = 'IS_AI_WORKFLOW_GENERATION_ENABLED',
  /** Enable the Novu Wizard LLM Gateway (`POST /v2/llm/messages`) for an organization. Enterprise-only. */
  IS_LLM_GATEWAY_ENABLED = 'IS_LLM_GATEWAY_ENABLED',
  IS_CLICKHOUSE_BATCHING_ENABLED = 'IS_CLICKHOUSE_BATCHING_ENABLED',
  IS_ORG_KILLSWITCH_FLAG_ENABLED = 'IS_ORG_KILLSWITCH_FLAG_ENABLED',
  IS_USAGE_REPORT_ENABLED = 'IS_USAGE_REPORT_ENABLED',
  IS_USAGE_REPORT_DELAY_ENABLED = 'IS_USAGE_REPORT_DELAY_ENABLED',
  IS_STEP_RESOLVER_ENABLED = 'IS_STEP_RESOLVER_ENABLED',
  IS_ACTION_STEP_RESOLVER_ENABLED = 'IS_ACTION_STEP_RESOLVER_ENABLED',
  /** Enable conversational Agents UI in the dashboard; create the boolean in LaunchDarkly for cloud, or set `VITE_IS_CONVERSATIONAL_AGENTS_ENABLED` when self-hosted. */
  IS_CONVERSATIONAL_AGENTS_ENABLED = 'IS_CONVERSATIONAL_AGENTS_ENABLED',
  /** Enable WhatsApp Embedded Signup (Meta Tech Provider) in the agent onboarding guide; create the boolean in LaunchDarkly for cloud, or set `VITE_IS_WHATSAPP_EMBEDDED_SIGNUP_ENABLED` when self-hosted. */
  IS_WHATSAPP_EMBEDDED_SIGNUP_ENABLED = 'IS_WHATSAPP_EMBEDDED_SIGNUP_ENABLED',
  /** Enable managed-runtime mode for Agents (e.g. Claude Platform). Create the boolean in LaunchDarkly for cloud, or set `VITE_IS_MANAGED_AGENT_RUNTIME_ENABLED` when self-hosted. */
  IS_MANAGED_AGENT_RUNTIME_ENABLED = 'IS_MANAGED_AGENT_RUNTIME_ENABLED',
  /** Enable Novu-managed demo Claude provider auto-provisioned on dev environments. Create the boolean in LaunchDarkly for cloud, or set `VITE_IS_DEMO_MANAGED_CLAUDE_ENABLED` when self-hosted. */
  IS_DEMO_MANAGED_CLAUDE_ENABLED = 'IS_DEMO_MANAGED_CLAUDE_ENABLED',
  /**
   * Enable framework `ctx.ask` / `ctx.approve` / `ctx.choose` / `ctx.tell` human
   * interactions delivered into the agent conversation. Create the boolean in
   * LaunchDarkly for cloud, or set `IS_AGENT_HUMAN_HITL_ENABLED` when self-hosted.
   */
  IS_AGENT_HUMAN_HITL_ENABLED = 'IS_AGENT_HUMAN_HITL_ENABLED',
  /**
   * Forward platform events Novu does not handle to the agent bridge (`onPlatformEvent`) and enable the platform API
   * proxy (`ctx.platformApi`). Create the boolean in LaunchDarkly for cloud, or set `IS_AGENT_PLATFORM_EVENTS_ENABLED`
   * when self-hosted (`VITE_IS_AGENT_PLATFORM_EVENTS_ENABLED` for the dashboard).
   */
  IS_AGENT_PLATFORM_EVENTS_ENABLED = 'IS_AGENT_PLATFORM_EVENTS_ENABLED',
  /**
   * Offer WhatsApp as an Agent Inbox channel (the `whatsapp` human via). Off means absent from
   * channel lists, invite pages and via validation. Create the boolean in LaunchDarkly for cloud,
   * or set `IS_AGENT_INBOX_WHATSAPP_ENABLED` when self-hosted.
   */
  IS_AGENT_INBOX_WHATSAPP_ENABLED = 'IS_AGENT_INBOX_WHATSAPP_ENABLED',
  /**
   * Enable the Web Chat channel (subscriber `/v1/web-chat/*`, useWebChat wayfinder).
   * Requires conversational agents. Create the boolean in LaunchDarkly for cloud, or set
   * `IS_AGENT_WEB_CHAT_ENABLED` when self-hosted (`VITE_IS_AGENT_WEB_CHAT_ENABLED` for dashboard).
   * Flag key kept as IS_AGENT_WEB_CHAT_ENABLED (LaunchDarkly / env already deployed).
   */
  IS_AGENT_WEB_CHAT_ENABLED = 'IS_AGENT_WEB_CHAT_ENABLED',
  /** Enable the "What's next" section on the agent overview. Create the boolean in LaunchDarkly for cloud, or set `VITE_IS_AGENT_WHATS_NEXT_ENABLED` when self-hosted. */
  IS_AGENT_WHATS_NEXT_ENABLED = 'IS_AGENT_WHATS_NEXT_ENABLED',
  /** Enable the MS Teams subscriber-rollout "What's next" guide (distribute the bot + connect end users) and its post-connect "Continue" CTA. When off, MS Teams shows the generic continue note and hides the rollout guide. Create the boolean in LaunchDarkly for cloud, or set `VITE_IS_AGENT_MSTEAMS_WHATS_NEXT_ENABLED` when self-hosted. */
  IS_AGENT_MSTEAMS_WHATS_NEXT_ENABLED = 'IS_AGENT_MSTEAMS_WHATS_NEXT_ENABLED',
  /** Enable the production-readiness "What's next" guide for the Novu email agent (own provider, verified domain/deliverability, branded inbound address, custom From, user rollout) and simplify the out-of-box email setup to address + test on cloud. When off, the email integration keeps its current single-guide behavior. Create the boolean in LaunchDarkly for cloud, or set `VITE_IS_AGENT_EMAIL_WHATS_NEXT_ENABLED` when self-hosted. */
  IS_AGENT_EMAIL_WHATS_NEXT_ENABLED = 'IS_AGENT_EMAIL_WHATS_NEXT_ENABLED',
  /** Enable Microsoft Teams Quick Setup in the dashboard; create the boolean in LaunchDarkly for cloud, or set `VITE_IS_MSTEAMS_QUICK_SETUP_ENABLED` when self-hosted. */
  IS_MSTEAMS_QUICK_SETUP_ENABLED = 'IS_MSTEAMS_QUICK_SETUP_ENABLED',
  /** Enable Slack Quick Setup in the dashboard; create the boolean in LaunchDarkly for cloud, or set `VITE_IS_SLACK_QUICK_SETUP_ENABLED` when self-hosted. */
  IS_SLACK_QUICK_SETUP_ENABLED = 'IS_SLACK_QUICK_SETUP_ENABLED',
  /**
   * Enable NovuCopilot on Slack — the Novu-hosted Slack agent that lets a customer create Novu
   * workflows by chatting in Slack.
   */
  IS_NOVU_COPILOT_SLACK_ENABLED = 'IS_NOVU_COPILOT_SLACK_ENABLED',
  /**
   * Route the Copilot's workflow tool calls (Slack Copilot and dashboard sidekick) through the
   * in-process MCP workflow tools (`@novu/mcp-server/tools`) and the API over loopback, instead of
   * calling the workflow use cases directly. Per organization, default off. Needs
   * `NOVU_INTERNAL_AUTH_SECRET`; without it the Copilot keeps the direct path.
   */
  IS_COPILOT_MCP_TOOLS_ENABLED = 'IS_COPILOT_MCP_TOOLS_ENABLED',
  /**
   * Run the Copilot's turns (Slack Copilot and web-chat) on Claude through AWS Bedrock instead of OpenAI, with a Bedrock
   * Guardrail in place of OpenAI moderation, both in the cluster's geography. Per organization, default off. Acts only
   * where all `AI_BEDROCK_*` env vars are set; otherwise the Copilot stays on OpenAI. Turning it off moves the next turn
   * to OpenAI.
   */
  IS_COPILOT_BEDROCK_ENABLED = 'IS_COPILOT_BEDROCK_ENABLED',
  /** Copilot in the workflow editor runs on the agent web-chat channel inside the existing sidebar instead of the legacy AI chat. The agent refuses web-chat turns while it is off. */
  IS_COPILOT_WEB_CHAT_ENABLED = 'IS_COPILOT_WEB_CHAT_ENABLED',
  /** Shows the web-chat Copilot as a bottom-right launcher and popover instead of the sidebar. Only read when IS_COPILOT_WEB_CHAT_ENABLED is on. */
  IS_COPILOT_WEB_CHAT_POPOVER_ENABLED = 'IS_COPILOT_WEB_CHAT_POPOVER_ENABLED',
  /** Enable the Domains management page in the dashboard. */
  IS_DOMAINS_PAGE_ENABLED = 'IS_DOMAINS_PAGE_ENABLED',
  /** Enable Domain Connect auto-configuration for inbound email domains. */
  IS_DOMAIN_CONNECT_INBOUND_EMAIL_ENABLED = 'IS_DOMAIN_CONNECT_INBOUND_EMAIL_ENABLED',
  /**
   * Enable MCP connections that use Novu's pre-registered OAuth app
   * (`auth mode = 'novu-app'`). Gates both `EnableAgentMcpServer` for any
   * catalog entry whose `oauth.mode === 'novu-app'` and `GenerateMcpOAuthUrl`
   * when it resolves to the novu-app branch. DCR connections are never gated
   * by this flag.
   */
  IS_MCP_NOVU_APP_ENABLED = 'IS_MCP_NOVU_APP_ENABLED',
  /**
   * Enable MCP connections where OAuth is fully delegated to the managed
   * agent runtime provider (`auth mode = 'provider-managed'`). Gates the
   * "Add from Claude" flow in the dashboard and the
   * `POST .../mcp-servers/:mcpId/provider-vault` endpoint. When off,
   * provider-managed catalog rows still appear in the picker but the Add
   * button is disabled.
   */
  IS_MCP_PROVIDER_MANAGED_ENABLED = 'IS_MCP_PROVIDER_MANAGED_ENABLED',
  /**
   * Temporary flag for rolling secret key rotation. When enabled, customers can
   * create a second API key (`POST /v1/environments/api-keys`) and delete a specific
   * key (`DELETE /v1/environments/api-keys/:hash`) so they can rotate keys without
   * downtime. Also gates the multi-key UI on the dashboard API Keys page
   * (`VITE_IS_MULTIPLE_SECRET_KEYS_ALLOWED` when self-hosted). Enable per
   * organization for the duration of the rotation, then disable.
   */
  IS_MULTIPLE_SECRET_KEYS_ALLOWED = 'IS_MULTIPLE_SECRET_KEYS_ALLOWED',
  /**
   * Stop duplicating the trigger payload onto every job and every non-in-app
   * message. When enabled, new jobs and email/SMS/push messages no longer
   * persist `payload`; readers resolve it from the parent notification via
   * `_notificationId`. In-app messages keep their payload for legacy feed
   * filtering. Read paths handle both shapes regardless of this flag, so it can
   * be toggled off at any time (forward-only, no data migration). Create the
   * boolean in LaunchDarkly for cloud, or set `IS_PAYLOAD_DEDUP_ENABLED` when
   * self-hosted.
   */
  IS_PAYLOAD_DEDUP_ENABLED = 'IS_PAYLOAD_DEDUP_ENABLED',
  /**
   * Stop duplicating the trigger overrides onto every job. Overrides are always
   * persisted once on the parent notification; when enabled, new jobs no longer
   * persist `overrides` and readers resolve them from the notification via
   * `_notificationId`. Read paths handle both shapes regardless of this flag, so
   * it can be toggled off at any time (forward-only, no data migration). Create
   * the boolean in LaunchDarkly for cloud, or set `IS_OVERRIDES_DEDUP_ENABLED`
   * when self-hosted.
   */
  IS_OVERRIDES_DEDUP_ENABLED = 'IS_OVERRIDES_DEDUP_ENABLED',
  /**
   * Trace step condition evaluation in the activity feed regardless of outcome:
   * a "step conditions matched" detail when conditions pass, and a "step was
   * skipped based on steps conditions" detail when they do not (v2 skip
   * conditions, HTTP Request steps, and legacy v1 filters including webhook
   * filters). Legacy v1 skipped steps still persist their skip detail when
   * this flag is off. Create the boolean in LaunchDarkly for cloud, or set
   * `IS_STEP_CONDITIONS_EVALUATION_TRACE_ENABLED` when self-hosted.
   */
  IS_STEP_CONDITIONS_EVALUATION_TRACE_ENABLED = 'IS_STEP_CONDITIONS_EVALUATION_TRACE_ENABLED',
  /**
   * Stop embedding the fully populated workflow step (message template
   * `content`, `controls`, `cta`, `variables`, variants' templates, `output`
   * schemas, etc.) onto every job's `step`. When enabled, new jobs persist a
   * lean step (ids, filters, metadata, a `{ _id, type }` template stub) and the
   * worker rehydrates the full template at execution time (see
   * StepTemplateHydrationService for the resolution/fallback order). Jobs
   * written while the flag is off (and all pre-existing jobs) carry the full
   * snapshot and skip hydration entirely, so the flag is forward-only and safe
   * to toggle off at any time (no data migration). Create the boolean in
   * LaunchDarkly for cloud, or set `IS_JOB_STEP_DEDUP_ENABLED` when self-hosted.
   */
  IS_JOB_STEP_DEDUP_ENABLED = 'IS_JOB_STEP_DEDUP_ENABLED',
  /** Enable the Tool channel (PagerDuty, Opsgenie, and custom webhooks). */
  IS_TOOL_CHANNEL_ENABLED = 'IS_TOOL_CHANNEL_ENABLED',
  /**
   * Enable assigning an agent to a workflow in the dashboard ("Send & reply via agent").
   * Create the boolean in LaunchDarkly for cloud, or set
   * `VITE_IS_WORKFLOW_AGENT_ASSIGNMENT_ENABLED` when self-hosted.
   */
  IS_WORKFLOW_AGENT_ASSIGNMENT_ENABLED = 'IS_WORKFLOW_AGENT_ASSIGNMENT_ENABLED',
  /** Enable per-provider content overrides on chat steps (Slack schema, free-form elsewhere). */
  IS_CHAT_PROVIDER_OVERRIDES_ENABLED = 'IS_CHAT_PROVIDER_OVERRIDES_ENABLED',
  /**
   * Show per-integration content overrides on chat and tool steps in the dashboard. Stored
   * integration overrides are always applied at send time. Create the boolean in LaunchDarkly
   * for cloud, or set `VITE_IS_INTEGRATION_CONTENT_OVERRIDES_ENABLED` when self-hosted.
   */
  IS_INTEGRATION_CONTENT_OVERRIDES_ENABLED = 'IS_INTEGRATION_CONTENT_OVERRIDES_ENABLED',
  /** Enable per-provider content overrides on push steps (FCM/Expo schemas, free-form elsewhere). */
  IS_PUSH_PROVIDER_OVERRIDES_ENABLED = 'IS_PUSH_PROVIDER_OVERRIDES_ENABLED',

  /**
   * When true (default), the deprecated per-subscriber chat OAuth routes require
   * HMAC to be enabled on the Slack integration and a valid subscriber HMAC hash.
   * Target legacy organizations to false in LaunchDarkly so they can keep the
   * historical behavior during migration. Self-hosted: set
   * `IS_SUBSCRIBER_CHAT_OAUTH_HMAC_REQUIRED_ENABLED=false` to disable enforcement.
   */
  IS_SUBSCRIBER_CHAT_OAUTH_HMAC_REQUIRED_ENABLED = 'IS_SUBSCRIBER_CHAT_OAUTH_HMAC_REQUIRED_ENABLED',
  /**
   * When true (default), free-tier organizations are capped at `FREE_TIER_MAX_WORKFLOWS` workflows
   * per environment. Set to false in LaunchDarkly to fall back to `FREE_TIER_LEGACY_MAX_WORKFLOWS`
   * for an organization or segment. Self-hosted deployments ignore this flag and use the system ceiling.
   */
  IS_FREE_TIER_WORKFLOW_LIMIT_ENABLED = 'IS_FREE_TIER_WORKFLOW_LIMIT_ENABLED',
  /**
   * Organization-scoped, for Agent Inbox accounts (their backing organization): the onboarding where the operator
   * names their agent and picks its look, connects a host, and the agent then says hi with its card; and that new
   * card on the agent's public page, on Configure and in its link preview. Off keeps today's onboarding and card.
   * Create the boolean in LaunchDarkly for cloud, or set `IS_AGENT_INBOX_NEW_ONBOARDING_ENABLED=true` for the API
   * when self-hosted or local.
   */
  IS_AGENT_INBOX_NEW_ONBOARDING_ENABLED = 'IS_AGENT_INBOX_NEW_ONBOARDING_ENABLED',
  /**
   * Organization-scoped, Novu Cloud only: the onboarding a new organization gets right after sign-up, where the
   * user's own coding agent sets up workflows and `<Inbox />` from one prompt and the dashboard shows its progress
   * until the first notification is delivered. Off keeps today's onboarding. Organizations that already finished
   * onboarding are not affected. Create the boolean in LaunchDarkly; self-hosted deployments ignore this flag.
   * Default off.
   */
  IS_AGENT_SETUP_ONBOARDING_ENABLED = 'IS_AGENT_SETUP_ONBOARDING_ENABLED',
  /**
   * Organization-scoped: short-lived subscriber tokens signed by Novu (ES256) for the browser components, accepted
   * alongside `subscriberHash`. Create the boolean in LaunchDarkly for cloud, or set
   * `IS_SUBSCRIBER_TOKENS_ENABLED=true` for the API when self-hosted. Default off.
   */
  IS_SUBSCRIBER_TOKENS_ENABLED = 'IS_SUBSCRIBER_TOKENS_ENABLED',
  /**
   * Organization-scoped: while `API_KEY_REVOCATION_POLICY` is in `block_except_allowed`, secret keys created before its
   * cutoff also stop signing subscriber and context hashes (Inbox and notification center sessions, chat connect
   * links and web chat), as they do in `block_all`. The allowed routes keep working. `off` and `warn` ignore it.
   * Create the boolean in LaunchDarkly for cloud, or set `IS_API_KEY_REVOCATION_HMAC_BLOCK_ENABLED=true` for the API
   * when self-hosted. Default off.
   */
  IS_API_KEY_REVOCATION_HMAC_BLOCK_ENABLED = 'IS_API_KEY_REVOCATION_HMAC_BLOCK_ENABLED',
  /**
   * Organization-scoped: besides the trigger requests, logs every API request made with a secret key, success or
   * error, to ClickHouse (`requests_v2`) and lists it in Activity → Requests. These rows keep the route, status,
   * duration, IP, user agent and key ending, but no request body, query string or success response body; an error
   * keeps only what failed, and integration routes keep no body. Dashboard sessions, Inbox subscribers and keyless
   * calls are never logged this way. The API still needs `IS_ANALYTICS_LOGS_ENABLED=true`, which gates all request
   * logging. Create the boolean in LaunchDarkly for cloud, or set `IS_API_KEY_REQUEST_LOGS_ENABLED=true` for the API
   * when self-hosted. Default off.
   */
  IS_API_KEY_REQUEST_LOGS_ENABLED = 'IS_API_KEY_REQUEST_LOGS_ENABLED',

  // String flags
  USAGE_REPORT_TRIGGER_SECRET = 'USAGE_REPORT_TRIGGER_SECRET',
  USAGE_REPORT_OVERRIDE_EMAIL = 'USAGE_REPORT_OVERRIDE_EMAIL',
  /**
   * Organization-scoped JSON (a JSON flag, or a string holding JSON) that limits what secret keys created before a
   * cutoff can do, so they can be revoked without deleting them:
   * `{ "mode": "off" | "warn" | "block_except_allowed" | "block_all", "keysCreatedBefore": "<UTC date-time>",
   * "allowedRoutes": ["POST /v1/events/trigger"] }`. `warn` only asks for rotation in the dashboard,
   * `block_except_allowed` keeps `allowedRoutes` working (the event trigger and agent reply routes when omitted) and
   * rejects everything else, `block_all` rejects every call and stops the keys' subscriber and context hashes from
   * counting (`IS_API_KEY_REVOCATION_HMAC_BLOCK_ENABLED` does that in `block_except_allowed` too). Keys created at or
   * after `keysCreatedBefore` are never limited. Missing, invalid or `off` changes nothing. Set it as an environment
   * variable when self-hosted.
   */
  API_KEY_REVOCATION_POLICY = 'API_KEY_REVOCATION_POLICY',
  /**
   * Organization-scoped JSON list (a JSON flag, or a string holding JSON) of the dashboard pages the Copilot opens on
   * outside the workflow editor, such as `["activity", "subscribers"]` (`CopilotPageEnum`). Each name turns on that
   * page's launcher and its tool group in the Copilot session. Read with `parseCopilotPages`; missing or invalid
   * keeps every page off. Only applies while `IS_COPILOT_WEB_CHAT_ENABLED` is on.
   */
  COPILOT_PAGES = 'COPILOT_PAGES',

  // Numeric flags
  MAX_WORKFLOW_LIMIT_NUMBER = 'MAX_WORKFLOW_LIMIT_NUMBER',
  MAX_LAYOUT_LIMIT_NUMBER = 'MAX_LAYOUT_LIMIT_NUMBER',
  MAX_STEPS_PER_WORKFLOW_LIMIT_NUMBER = 'MAX_STEPS_PER_WORKFLOW_LIMIT_NUMBER',
  MAX_DEFER_DURATION_IN_MS_NUMBER = 'MAX_DEFER_DURATION_IN_MS_NUMBER',
  MAX_THROTTLE_WINDOW_DURATION_IN_MS_NUMBER = 'MAX_THROTTLE_WINDOW_DURATION_IN_MS_NUMBER',
  LOG_EXPIRATION_DAYS_NUMBER = 'LOG_EXPIRATION_DAYS_NUMBER',
  MAX_DATE_ANALYTICS_ENABLED_NUMBER = 'MAX_DATE_ANALYTICS_ENABLED_NUMBER',
  MAX_ENVIRONMENT_COUNT = 'MAX_ENVIRONMENT_COUNT',
  MAX_SUBSCRIBER_DEVICE_TOKENS_NUMBER = 'MAX_SUBSCRIBER_DEVICE_TOKENS_NUMBER',
  MAX_ENVIRONMENT_VARIABLES_LIMIT_NUMBER = 'MAX_ENVIRONMENT_VARIABLES_LIMIT_NUMBER',
  MAX_STEP_RESOLVERS_NUMBER = 'MAX_STEP_RESOLVERS_NUMBER',
  /**
   * Max conditions (or nested groups) allowed in a single step-conditions group.
   * Default is 10 when the flag is unset, invalid, or below 1. Create the number
   * in LaunchDarkly for cloud, or set `VITE_MAX_STEP_CONDITIONS_PER_GROUP_NUMBER`
   * when self-hosted.
   */
  MAX_STEP_CONDITIONS_PER_GROUP_NUMBER = 'MAX_STEP_CONDITIONS_PER_GROUP_NUMBER',
  MAX_DOMAINS_LIMIT_NUMBER = 'MAX_DOMAINS_LIMIT_NUMBER',
  MAX_AGENTS_LIMIT_NUMBER = 'MAX_AGENTS_LIMIT_NUMBER',
  MAX_CUSTOM_EMAIL_DOMAINS_NUMBER = 'MAX_CUSTOM_EMAIL_DOMAINS_NUMBER',
  /**
   * When greater than 0, stands in for the included events under an on-demand limit above them,
   * replaces the tier-derived usage-alert cap otherwise, and lowers the candidate query to 75% of
   * this value. 0 keeps the real cap. Set it in the staging environment only.
   */
  USAGE_ALERTS_ALLOWANCE_OVERRIDE_NUMBER = 'USAGE_ALERTS_ALLOWANCE_OVERRIDE_NUMBER',
  IS_ANALYTICS_PAGE_ENABLED = 'IS_ANALYTICS_PAGE_ENABLED',
  IS_LEGACY_SELECTOR_BUTTON_VISIBLE = 'IS_LEGACY_SELECTOR_BUTTON_VISIBLE',
  /**
   * Shows the redesigned Integration Store (tabs, new cards, the manage drawer, connection tests) in place of the
   * previous one, on the same routes. Dashboard only; masking saved secrets is `IS_INTEGRATION_CREDENTIALS_MASK_ENABLED`.
   * Create the boolean in LaunchDarkly for cloud and make it available to client-side SDKs. Self-hosted, set
   * `VITE_IS_INTEGRATION_STORE_V_2_ENABLED=true` (dashboard). Default off.
   */
  IS_INTEGRATION_STORE_V_2_ENABLED = 'IS_INTEGRATION_STORE_V_2_ENABLED',
  /**
   * Has the API return saved integration secrets masked to dashboard members instead of decrypted. Either
   * Integration Store works with it on or off: a mask sent back on save is restored to the stored value. Create the
   * boolean in LaunchDarkly for cloud. Self-hosted, set `IS_INTEGRATION_CREDENTIALS_MASK_ENABLED=true` (API).
   * Default off.
   */
  IS_INTEGRATION_CREDENTIALS_MASK_ENABLED = 'IS_INTEGRATION_CREDENTIALS_MASK_ENABLED',
  /**
   * Has the API return subscriber credentials (channel connection access tokens and channel endpoint secrets) masked
   * to API-key callers instead of decrypted. A mask sent back on update is restored to the stored value. Dashboard
   * members follow `IS_INTEGRATION_CREDENTIALS_MASK_ENABLED`. Organization-scoped. Create the boolean in LaunchDarkly
   * for cloud. Self-hosted, set `IS_SUBSCRIBER_CREDENTIALS_API_KEY_MASK_ENABLED=true` (API). Default off.
   */
  IS_SUBSCRIBER_CREDENTIALS_API_KEY_MASK_ENABLED = 'IS_SUBSCRIBER_CREDENTIALS_API_KEY_MASK_ENABLED',
  /**
   * Records config and access changes in the audit log, for an organization whose plan includes audit logs, and
   * shows the Audit logs tab under Activity. Organization-scoped. Create the boolean in LaunchDarkly for cloud and
   * make it available to client-side SDKs. Self-hosted Enterprise, set `IS_AUDIT_LOGS_ENABLED=true` (API) and
   * `VITE_IS_AUDIT_LOGS_ENABLED=true` (dashboard). Default off.
   */
  IS_AUDIT_LOGS_ENABLED = 'IS_AUDIT_LOGS_ENABLED',
  /**
   * Shows the Data privacy section in Organization settings and lets Owners and Admins turn on Hide and Filter, for an
   * organization whose plan includes Data privacy and that has RBAC on. Organization-scoped. Create the boolean in
   * LaunchDarkly for cloud and make it available to client-side SDKs. Self-hosted Enterprise, set
   * `IS_DATA_PRIVACY_ENABLED=true` (API) and `VITE_IS_DATA_PRIVACY_ENABLED=true` (dashboard). Default off.
   */
  IS_DATA_PRIVACY_ENABLED = 'IS_DATA_PRIVACY_ENABLED',
}

export type FeatureFlags = {
  [key in FeatureFlagsKeysEnum]: boolean | number | string | undefined;
};

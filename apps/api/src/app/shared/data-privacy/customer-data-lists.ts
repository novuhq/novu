import type { RepositoryLists } from './customer-data-reach';

/**
 * The lists the reach walk (`customer-data-reach.ts`) reads. Every repository class goes on the first or the second,
 * and the route check fails a new one on neither.
 */

/**
 * Repositories whose records hold customer data, the data Hide hides: payloads and step results, message content and
 * agent conversations, subscriber details and credentials. A `@NoCustomerData` route whose code can reach one of these
 * is called by the Author leak test, which proves the label right.
 */
export const CUSTOMER_DATA_REPOSITORIES: Record<string, string> = {
  SubscriberRepository: 'subscriber names, emails, phone numbers, avatars, custom data and credentials',
  MessageRepository: 'rendered message content and trigger payloads',
  NotificationRepository: 'trigger payloads, overrides and recipients',
  JobRepository: 'step payloads, overrides and digested events',
  ExecutionDetailsRepository: 'raw step results and provider responses',
  ConversationRepository: 'agent conversation titles and participants',
  ConversationActivityRepository: 'agent messages and tool inputs and outputs',
  ChannelConnectionRepository: 'subscribers’ channel credentials',
  McpConnectionRepository: 'subscribers’ MCP access and refresh tokens',
  ChannelEndpointRepository: 'subscribers’ channel addresses, such as phone numbers and chat IDs',
  HumanContactRepository: 'contact names, emails and phone numbers',
  HumanInteractionRepository: 'interaction messages and contact details',
  RequestLogRepository: 'API request and response bodies',
  TraceLogRepository: 'step results and request bodies in run traces',
  StepRunV2Repository: 'step inputs and results',
};

/**
 * Classes that look services up at run time (`ModuleRef`), with what they look up, reviewed to reach no customer data.
 * The walk can't follow a lookup, so any other class that uses `ModuleRef` counts as reaching customer data.
 */
export const REVIEWED_RUNTIME_LOOKUPS: Record<string, string> = {
  AuditEventPresence: 'team members (MEMBER_REPOSITORY)',
  AuditLogService: 'the audit log recorder, which writes audit events',
  AuditWebhookSender: 'the cache',
  CompileEmailTemplate: 'organization branding, through its base class',
  ContentTemplatesController: 'the translations service',
  ControlsTranslationService: 'the translations module',
  CreateWorkflowV0: 'the translations service',
  DeleteLayoutUseCase: 'the Enterprise use case that deletes translation groups',
  DeleteWorkflowUseCase: 'the Enterprise use case that deletes translation groups',
  GenerateManagedAgent: 'the LLM service',
  GetChanges: 'the translations service',
  GetWorkflowVariables: 'the translations service',
  HumanBackingAccounts: 'the Enterprise use cases for operators’ Clerk accounts',
  LinkEntitiesService: 'the organization sync use case',
  PatchWorkflowUsecase: 'the translations service',
  PromoteTranslationChange: 'the Enterprise use case that promotes translations',
  UpdateExternalOrganization: 'organization branding (EnrichOrganizationBrand)',
};

/** Repositories whose records hold no customer data, with what they hold. A new repository goes on one of the lists. */
export const NO_CUSTOMER_DATA_REPOSITORIES: Record<string, string> = {
  AgentIntegrationRepository: 'links between agents and integrations',
  AgentMcpServerRepository: 'agents’ MCP server settings',
  AgentRepository:
    'agents the team set up. `hosts.waitingMessage` holds a sender and subject, returned only by GET /human/agent/hosts',
  AgentToolTrustRepository: 'agent tools the team trusts',
  AiChatRepository: 'a member’s own Copilot chats about workflows and agents',
  AuditEventRepository: 'changes the team made to workflows, settings and members',
  BetterAuthOrganizationRepository: 'organization settings',
  ChangeRepository: 'workflow and layout changes waiting to be published',
  CommunityMemberRepository: 'team members',
  CommunityOrganizationRepository: 'organization settings',
  CommunityUserRepository: 'team members’ accounts',
  ContextRepository: 'contexts, which Hide leaves visible',
  ControlValuesRepository: 'step controls the team wrote',
  ConversationActivationRepository: 'when agent conversations started, without their content',
  DeliveryTrendCountsRepository: 'delivery counts',
  DomainRepository: 'email domains',
  DomainRouteRepository: 'email domain routes',
  EEMemberRepository: 'team members',
  EEOrganizationRepository: 'organization settings',
  EEUserRepository: 'team members’ accounts',
  EnvironmentRepository: 'environments',
  EnvironmentVariableRepository: 'environment variables',
  FeedRepository: 'in-app feeds',
  IntegrationRepository: 'provider integrations, whose credentials are masked on their own',
  LayoutRepository: 'email layouts',
  LocalizationGroupRepository: 'translations',
  LocalizationRepository: 'translations',
  MemberRepository: 'team members',
  MessageTemplateRepository: 'message templates the team wrote',
  NotificationGroupRepository: 'workflow groups',
  NotificationTemplateRepository: 'workflows the team wrote',
  OrganizationRepository: 'organization settings',
  PreferencesRepository: 'workflow and subscriber channel preferences',
  SnapshotRepository: 'Copilot snapshots of workflows and agents',
  TenantRepository: 'tenants, which Hide leaves visible',
  TopicRepository: 'topics, which Hide leaves visible',
  TopicSubscribersRepository: 'topic subscriptions by subscriber ID, which stays visible',
  TraceRollupRepository: 'run counts by status',
  TranslationGroupRepository: 'translations',
  TranslationRepository: 'translations',
  UserRepository: 'team members’ accounts',
  WorkflowOverrideRepository: 'workflow settings per tenant',
  WorkflowRunCountRepository: 'run counts',
};

/** All three lists, as the route check and the Author leak test give them to the reach walk. */
export const REACH_LISTS: RepositoryLists = {
  customerData: CUSTOMER_DATA_REPOSITORIES,
  noCustomerData: NO_CUSTOMER_DATA_REPOSITORIES,
  reviewedLookups: REVIEWED_RUNTIME_LOOKUPS,
};

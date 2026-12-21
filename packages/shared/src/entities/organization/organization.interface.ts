import { ApiServiceLevelEnum, IndustryEnum, ProductUseCases } from '../../types';

export type BrandEnrichmentStatus = 'pending' | 'completed' | 'failed' | 'not_available';
export type OnboardingWorkflowsStatus = 'pending' | 'generating' | 'completed' | 'failed' | 'skipped';

export interface IBrandLogo {
  url: string;
  type: 'icon' | 'logo';
  mode: 'light' | 'dark' | 'has_opaque_background';
}

export interface IBrandColor {
  hex: string;
  name: string;
}

export interface IBrandEnrichment {
  industry?: { industry: string; subindustry: string }[];
  companyTitle?: string;
  companyDescription?: string;
  logos?: IBrandLogo[];
  colors?: IBrandColor[];
  enrichedAt?: string;
  status: BrandEnrichmentStatus;
}

export enum UsageAlertRecipientsEnum {
  /** Owners and admins. */
  ADMINS = 'admins',
  ALL_MEMBERS = 'all_members',
}

export interface IWorkflowRunsUsageLimit {
  /** On-demand workflow runs allowed on top of the included runs; `null` means no on-demand limit. */
  onDemandLimit: number | null;
}

export interface IUsageAlertSettings {
  enabled: boolean;
  sendTo: UsageAlertRecipientsEnum;
}

/**
 * Organization-configured workflow-run limit and usage alert settings, stored and sent over the API in this shape.
 * Absent on the organization means the defaults.
 */
export interface IOrganizationUsageLimits {
  workflowRuns: IWorkflowRunsUsageLimit;
  /**
   * Rejects new workflow runs once usage reaches the included runs plus the on-demand limit, or the included runs when
   * there is no on-demand limit.
   */
  pauseAtLimit: boolean;
  alerts: IUsageAlertSettings;
}

/** The admin who turned Copilot on, with their name as it was then. */
export interface IOrganizationCopilotEnabledBy {
  /** The admin's user id, or the Clerk id of the Novu staff member signed in as them. */
  _userId: string;
  name: string;
}

/**
 * Organization-wide Novu Copilot switches, set by an admin in Organization settings, and who turned Copilot on. Copilot
 * is opt-in: the dashboard and Slack switches are off until an admin turns them on, edits are on. Read the switches
 * through `resolveCopilotSettings`.
 */
export interface IOrganizationCopilotSettings {
  /** Members can ask Copilot on dashboard pages; it acts with each member's own role. */
  dashboardEnabled?: boolean;
  /** Members can @mention the Novu Copilot in Slack channels where the app is installed. */
  slackEnabled?: boolean;
  /** Copilot may change workflows, integrations and subscribers in Development; off, it only answers. */
  editsEnabled?: boolean;
  /** Set when an admin turns the dashboard switch on, cleared when it is turned off. */
  enabledBy?: IOrganizationCopilotEnabledBy;
  /** When `enabledBy` turned the dashboard switch on. */
  enabledAt?: string;
}

export const DATA_PRIVACY_PAYLOAD_MODES = ['off', 'all', 'sensitive'] as const;

/** What Hide covers in payloads and step results: nothing, every field, or only the fields that match a sensitive field. */
export type DataPrivacyPayloadMode = (typeof DATA_PRIVACY_PAYLOAD_MODES)[number];

/** The Owner or Admin who last saved the Data privacy settings, with their name as it was then. */
export interface IOrganizationDataPrivacyUpdatedBy {
  /** The member's user id, or the Clerk id of the Novu staff member signed in as them. */
  _userId: string;
  name: string;
}

/**
 * The organization's Data privacy settings, saved by an Owner or Admin in Organization settings. Hide masks customer
 * data from Authors and Viewers; Filter replaces the values of sensitive fields in what Novu keeps after delivery. Both
 * apply only in Production, with Enterprise and RBAC on. Read them through `resolveDataPrivacySettings`.
 */
export interface IOrganizationDataPrivacySettings {
  hide?: {
    enabled?: boolean;
    payload?: DataPrivacyPayloadMode;
    messageContent?: boolean;
    /** Subscriber details, credentials included. */
    subscriber?: boolean;
  };
  filter?: {
    enabled?: boolean;
  };
  /** Words matched against field names. Absent until an Owner or Admin saves, which means the default words. */
  sensitiveFields?: string[];
  updatedBy?: IOrganizationDataPrivacyUpdatedBy;
  updatedAt?: string;
}

export interface IOrganizationEntity {
  _id: string;
  name: string;
  apiServiceLevel?: ApiServiceLevelEnum;
  isTrial?: boolean;
  /** User-configured notification appearance (logo, colors, fonts) in the Novu dashboard. */
  branding?: {
    color: string;
    logo: string;
    fontColor?: string;
    fontFamily?: string;
    contentBackground?: string;
    direction?: 'ltr' | 'rtl';
  };
  defaultLocale?: string;
  targetLocales?: string[];
  domain?: string;
  productUseCases?: ProductUseCases;
  industry?: IndustryEnum;
  language?: string[];
  removeNovuBranding?: boolean;
  /** External brand profile (industry, assets, copy) + enrichment pipeline status; used for AI onboarding, not in-app branding. */
  brandEnrichment?: IBrandEnrichment;
  /** Lifecycle of AI-generated onboarding workflow templates (snapshots). */
  onboardingWorkflowsStatus?: OnboardingWorkflowsStatus;
  usageLimits?: IOrganizationUsageLimits;
  copilotSettings?: IOrganizationCopilotSettings;
  dataPrivacySettings?: IOrganizationDataPrivacySettings;
  createdAt: string;
  updatedAt: string;
  externalId?: string;
  stripeCustomerId?: string;
  createdBy?: string;
}

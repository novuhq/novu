import type {
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditSourceEnum,
  IAuditEventResource,
  MemberRoleEnum,
  UserSessionData,
} from '@novu/shared';

/** Who made a change, when the request can't tell: the Copilot, a Clerk or Stripe webhook, a service. */
export type AuditActorInput = {
  type: AuditActorTypeEnum;
  id?: string;
  name?: string;
  email?: string;
  /** A person's role in the organization, when the code reporting the change knows it. */
  role?: MemberRoleEnum;
  /** A person's photo, when the code reporting the change knows it. */
  imageUrl?: string;
  /** For Novu support: the member whose account the staff member was signed in as. */
  actingAs?: { id: string; name?: string; email?: string };
};

/** One change, reported to the audit log by the code that made it, after it succeeded. */
export type AuditReport = {
  action: AuditActionEnum;
  organizationId: string;
  /** Missing for organization-wide changes, such as members, sign-ins and billing. */
  environmentId?: string;
  /**
   * The environments an organization-wide change touched, such as those whose value of a variable it changed, so the
   * Environment filter finds it under each of them.
   */
  environmentIds?: string[];
  resource: IAuditEventResource;
  /**
   * Ids of other resources the change took in, such as each workflow a publish changed, by its id and a workflow also by
   * its identifier, so the Resource ID filter finds the event under each. Kept for search only: the read API and the
   * audit webhooks leave them out.
   */
  relatedResourceIds?: string[];
  /**
   * The resource before and after an update; only the fields that changed are kept. A create may give `after` alone,
   * what the resource starts with: each of its fields is kept, with no value before.
   */
  before?: unknown;
  after?: unknown;
  /** Field paths or key names in `before` and `after` that hold secrets, beyond the ones every resource shares. */
  secretFields?: string[];
  /** Facts specific to the action, such as the role an invite gives. */
  details?: Record<string, unknown>;
  /** Who made the change and how it arrived, for changes that don't come from a signed-in request. */
  actor?: AuditActorInput;
  source?: AuditSourceEnum;
  /** Where the change came from, when a webhook says so, such as Clerk's `client_ip`. */
  ip?: string;
  userAgent?: string;
  /**
   * Names this change for reports that can arrive twice, such as a webhook delivered again: a later report with the
   * same key in the same organization records nothing.
   */
  idempotencyKey?: string;
};

/** A report for one organization's audit log; the hook fills in the organization. */
export type AuditScopedReport = Omit<AuditReport, 'organizationId'>;

/**
 * Builds a report. It runs only while the organization's changes are recorded, so it may read or decrypt what the
 * event needs; returning undefined records nothing.
 */
export type AuditReportBuilder = () => AuditScopedReport | undefined | Promise<AuditScopedReport | undefined>;

/**
 * One organization's audit log, checked once: whether its changes are recorded (Enterprise, the
 * IS_AUDIT_LOGS_ENABLED flag and, on Cloud, a plan with audit logs). Anything only the audit event needs goes
 * through it, so nothing extra runs while audit logs are off, and nothing in it can fail the change.
 */
export interface AuditScope {
  readonly isRecording: boolean;
  /**
   * Reads something only the event needs, such as the value a change replaces, and only while recording; it
   * returns undefined otherwise. A failed read is logged and returns undefined, and the scope then records nothing,
   * since its event would be incomplete.
   */
  read<T>(read: () => T | Promise<T>): Promise<T | undefined>;
  record(report: AuditScopedReport | AuditReportBuilder): Promise<void>;
}

/** What the current request tells about who is making a change and from where. */
export type AuditRequestFacts = {
  session?: UserSessionData;
  authScheme?: string;
  ip?: string;
  userAgent?: string;
  /** The `Novu-User-Agent` header the CLI and MCP server send, such as `novu-cli/2.4.0`. */
  novuUserAgent?: string;
  /** The secret key the request was made with, by the hash it is stored under. */
  secretKey?: { hash: string; last4?: string };
  /** Set by code that acts for someone the request doesn't name, such as the Copilot. */
  actor?: AuditActorInput;
  source?: AuditSourceEnum;
};

/** The enterprise recorder the hook hands each report to. */
export interface AuditLogRecorder {
  record(report: AuditReport, facts: AuditRequestFacts): Promise<void>;
  /** Whether the organization's changes are recorded at all. */
  isRecordedFor?(organizationId: string): Promise<boolean>;
}

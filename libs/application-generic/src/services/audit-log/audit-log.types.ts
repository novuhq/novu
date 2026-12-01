import type {
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditSourceEnum,
  IAuditEventResource,
  UserSessionData,
} from '@novu/shared';

/** Who made a change, when the request can't tell: the Copilot, a Clerk or Stripe webhook, a service. */
export type AuditActorInput = {
  type: AuditActorTypeEnum;
  id?: string;
  name?: string;
  email?: string;
};

/** One change, reported to the audit log by the code that made it, after it succeeded. */
export type AuditReport = {
  action: AuditActionEnum;
  organizationId: string;
  /** Missing for organization-wide changes, such as members, sign-ins and billing. */
  environmentId?: string;
  resource: IAuditEventResource;
  /** The resource before and after an update; only the fields that changed are kept. */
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
};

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
}

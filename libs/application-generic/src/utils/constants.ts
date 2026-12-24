export const TRANSLATIONS_SERVICE = 'TRANSLATIONS_SERVICE';
export const MANAGE_TRANSLATIONS = 'MANAGE_TRANSLATIONS';
/** The enterprise audit log recorder, provided by `@novu/ee-audit-logs` when it is loaded. */
export const AUDIT_LOG_RECORDER = 'AUDIT_LOG_RECORDER';
/** The Enterprise Hide policy (`IRedactionService`), provided by `@novu/ee-api` when it is loaded. */
export const REDACTION_SERVICE = 'REDACTION_SERVICE';
/**
 * Filters a run's and a conversation's stored copies: `sensitiveFieldFilterProvider`, the Enterprise service from
 * `@novu/ee-shared-services` under Enterprise and a no-op otherwise.
 */
export const SENSITIVE_FIELD_FILTER = 'SENSITIVE_FIELD_FILTER';

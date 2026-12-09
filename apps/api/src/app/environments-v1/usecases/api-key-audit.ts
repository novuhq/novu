import { AuditResourceTypeEnum, IAuditEventResource } from '@novu/shared';

/** How the dashboard names a secret key: by its last four characters. */
export function apiKeyDisplayName(key: string): string {
  return `…${key.slice(-4)}`;
}

/** A secret key in the audit log: kept by its hash, named as the dashboard names it. The key itself is never kept. */
export function apiKeyResource(hash: string, key: string): IAuditEventResource {
  return { type: AuditResourceTypeEnum.API_KEY, id: hash, name: apiKeyDisplayName(key) };
}

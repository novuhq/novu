import type { IncomingMessage, ServerResponse } from 'node:http';
import { type AuditRequest, runWithAuditRequest } from '@novu/application-generic';
import { getAuditClientIp } from '../utils/client-ip';

/** The request as the guards leave it: the session on `user`, and the first word of `Authorization` on `authScheme`. */
type AuditContextRequest = IncomingMessage & AuditRequest;

/**
 * Keeps the request within reach of the audit log for the rest of its handling, so a change recorded deep in a
 * use case can tell who made it and from where. It reads nothing from the request until a change is recorded:
 * the user the guards add later, the client IP, the user agents and the secret key are read then.
 */
export function auditRequestContextMiddleware(req: AuditContextRequest, _res: ServerResponse, next: () => void): void {
  runWithAuditRequest(req, () => getAuditClientIp(req), next);
}

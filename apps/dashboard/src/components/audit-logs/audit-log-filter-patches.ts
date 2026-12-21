import { AuditResourceTypeEnum, type IAuditEvent } from '@novu/shared';
import { type AuditLogFilters, ORGANIZATION_ENVIRONMENT } from '@/hooks/use-audit-logs-url-state';
import { auditActorFilterValue, isOrganizationWide } from './audit-log-format';

/*
 * The "Filter by…" actions of the hover cards and the drawer, so both narrow the log the same way: each sets one
 * filter to this event's value and keeps the others. Only View history replaces them.
 */

type FilterPatch = Partial<AuditLogFilters>;

export function filterByActorOf(event: Pick<IAuditEvent, 'actor'>): FilterPatch {
  return { actor: auditActorFilterValue(event.actor) };
}

export function filterByEventOf(event: Pick<IAuditEvent, 'action'>): FilterPatch {
  return { actions: [event.action] };
}

export function filterBySourceOf(event: Pick<IAuditEvent, 'source'>): FilterPatch {
  return { sources: [event.source] };
}

/** By the event's whole address, which matches only itself. */
export function filterByIpOf(event: Pick<IAuditEvent, 'ip'>): FilterPatch | undefined {
  return event.ip ? { ip: event.ip } : undefined;
}

/**
 * By the event's scope, as the Scope filter names it: the environment it happened in, or Organization for an
 * organization-wide event. An event that only touched environments, such as a variable's values, has none to filter by.
 */
export function filterByScopeOf(event: Pick<IAuditEvent, 'environment' | 'environmentIds'>): FilterPatch | undefined {
  if (event.environment) {
    return { environments: [event.environment.id] };
  }

  return isOrganizationWide(event) ? { environments: [ORGANIZATION_ENVIRONMENT] } : undefined;
}

/** The id a resource's history is found by: a workflow's identifier, so it covers the workflow in every environment. */
export function auditHistoryIdOf(resource: IAuditEvent['resource']): string {
  return resource.type === AuditResourceTypeEnum.WORKFLOW && resource.identifier ? resource.identifier : resource.id;
}

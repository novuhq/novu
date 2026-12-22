import { AuditResourceTypeEnum, type IAuditEvent, type IAuditResourceSummary } from '@novu/shared';
import { buildRoute, ROUTES } from '@/utils/routes';

/** A resource as the log names it: its kind, and what the address of its page may need. */
type NamedResource = { type: AuditResourceTypeEnum; id?: string; identifier?: string; name?: string };

/**
 * The dashboard page of a resource, for the kinds that have one, when the log names what the address needs: a
 * workflow or layout by its id, an agent by its identifier and a domain by its name, each in the environment it
 * belongs to, or an integration by its id, which the integrations page opens from any environment.
 */
export function auditResourcePathOf(resource: NamedResource, environmentSlug: string | undefined): string | undefined {
  const { type, id, identifier, name } = resource;

  if (type === AuditResourceTypeEnum.INTEGRATION) {
    return id ? buildRoute(ROUTES.INTEGRATIONS_UPDATE, { integrationId: id }) : undefined;
  }

  if (!environmentSlug) {
    return undefined;
  }

  if (type === AuditResourceTypeEnum.WORKFLOW && id) {
    return buildRoute(ROUTES.EDIT_WORKFLOW, { environmentSlug, workflowSlug: id });
  }

  if (type === AuditResourceTypeEnum.LAYOUT && id) {
    return buildRoute(ROUTES.LAYOUTS_EDIT, { environmentSlug, layoutSlug: id });
  }

  if (type === AuditResourceTypeEnum.AGENT && identifier) {
    return buildRoute(ROUTES.AGENT_DETAILS, { environmentSlug, agentIdentifier: identifier });
  }

  if (type === AuditResourceTypeEnum.DOMAIN && name) {
    return buildRoute(ROUTES.DOMAIN_DETAIL, { environmentSlug, domain: name });
  }

  return undefined;
}

/** The page of the resource an event is about, unless the event deleted it. */
export function eventResourcePathOf(
  event: Pick<IAuditEvent, 'action' | 'resource'>,
  environmentSlug: string | undefined
): string | undefined {
  return event.action.endsWith('.deleted') ? undefined : auditResourcePathOf(event.resource, environmentSlug);
}

/**
 * A resource's page is linked only once the log says the resource is still there: not while the log is asked, when it
 * can't answer, or when its newest change to the resource deleted it.
 */
export function linkedPathOf(
  path: string | undefined,
  summary: Pick<IAuditResourceSummary, 'isDeleted'> | undefined
): string | undefined {
  return path && summary && !summary.isDeleted ? path : undefined;
}

/**
 * Where a resource's name links. The read API marks whether the event's resource still exists, so the link is there
 * from the start: none once it's gone. A resource it couldn't check, or another resource a detail names, links once
 * the log's summary says it is still there.
 */
export function linkedResourcePathOf(
  path: string | undefined,
  { isDeleted, summary }: { isDeleted?: boolean; summary?: Pick<IAuditResourceSummary, 'isDeleted'> }
): string | undefined {
  if (isDeleted !== undefined) {
    return isDeleted ? undefined : path;
  }

  return linkedPathOf(path, summary);
}

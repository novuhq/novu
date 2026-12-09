import type { IEnvironment } from '@novu/shared';
import { useQuery } from '@tanstack/react-query';
import {
  type AuditActorsQuery,
  type AuditEventsQuery,
  getAuditActors,
  getAuditEvent,
  getAuditEvents,
  getAuditResourceSummary,
} from '@/api/audit-logs';
import { useAuth } from '@/context/auth/hooks';
import { useEnvironment } from '@/context/environment/hooks';
import { QueryKeys } from '@/utils/query-keys';

/** The audit log is the organization's; an environment only signs the request. */
export function requireEnvironment(environment: IEnvironment | undefined): IEnvironment {
  if (!environment) {
    throw new Error('An environment is required to read the audit log');
  }

  return environment;
}

/**
 * The audit log's queries show their failures in the page, the card or the filter that asked, with a way to try
 * again, so the app-wide error toast stays off for them.
 */
const IN_PLACE_ERRORS = { showError: false };

/** One page of the organization's audit log; its previous page stays on screen while the next one loads. */
export function useFetchAuditEvents(query: AuditEventsQuery, { enabled = true }: { enabled?: boolean } = {}) {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();
  const organizationId = currentOrganization?._id;

  return useQuery({
    queryKey: [QueryKeys.fetchAuditEvents, organizationId, query],
    queryFn: ({ signal }) => getAuditEvents(requireEnvironment(currentEnvironment), query, signal),
    enabled: enabled && Boolean(currentEnvironment && currentOrganization),
    // Another organization's page never stands in: after a switch the list waits for the new organization's page.
    // A new function each render, so a page that is already standing in is checked again after a switch.
    placeholderData: (previousPage, previousQuery) =>
      previousQuery?.queryKey[1] === organizationId ? previousPage : undefined,
    refetchOnWindowFocus: false,
    meta: IN_PLACE_ERRORS,
  });
}

/** One audit event, for a drawer opened from a link before its row is on the page. */
export function useFetchAuditEvent(eventId: string | null, { enabled = true }: { enabled?: boolean } = {}) {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();

  return useQuery({
    queryKey: [QueryKeys.fetchAuditEvent, currentOrganization?._id, eventId],
    queryFn: () => getAuditEvent(requireEnvironment(currentEnvironment), eventId ?? ''),
    enabled: enabled && Boolean(eventId && currentEnvironment && currentOrganization),
    retry: false,
    refetchOnWindowFocus: false,
    // The drawer says what happened in place: that the event is gone, or a failure with Try again.
    meta: IN_PLACE_ERRORS,
  });
}

/** Everyone who acted in the log in the chosen time range, for the Actor filter. */
export function useFetchAuditActors(query: AuditActorsQuery, { enabled = true }: { enabled?: boolean } = {}) {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();

  return useQuery({
    queryKey: [QueryKeys.fetchAuditActors, currentOrganization?._id, query],
    queryFn: ({ signal }) => getAuditActors(requireEnvironment(currentEnvironment), query, signal),
    enabled: enabled && Boolean(currentEnvironment && currentOrganization),
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
    meta: IN_PLACE_ERRORS,
  });
}

/** What the log knows about one resource, read when its card opens and kept for a minute. */
export function useFetchAuditResourceSummary(resourceId: string) {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();

  return useQuery({
    queryKey: [QueryKeys.fetchAuditResourceSummary, currentOrganization?._id, resourceId],
    queryFn: ({ signal }) => getAuditResourceSummary(requireEnvironment(currentEnvironment), resourceId, signal),
    enabled: Boolean(resourceId && currentEnvironment && currentOrganization),
    staleTime: 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    // A resource the log has nothing about answers 404, which the card and the drawer read as no history.
    meta: IN_PLACE_ERRORS,
  });
}

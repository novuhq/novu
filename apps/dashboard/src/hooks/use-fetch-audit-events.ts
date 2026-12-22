import type { IAuditEventsPage, IEnvironment } from '@novu/shared';
import { type QueryClient, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { NovuApiError } from '@/api/api.client';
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

/** Tries a failed read again a few times, unless the API refused it: asking again gets the same answer. */
export function retryUnlessRefused(failureCount: number, error: Error): boolean {
  const isRefused = error instanceof NovuApiError && error.status >= 400 && error.status < 500;

  return !isRefused && failureCount < 3;
}

/**
 * How long a page of the log counts as fresh. The page the drawer reads for a step is the one the list turns to a
 * moment later, and the list shows it without reading it again: each read also asks Clerk and Svix what is gone.
 */
export const AUDIT_EVENTS_PAGE_STALE_MS = 10 * 1000;

/** One page of the log, as the list reads it and as the drawer's steps read the page next to it ahead of the list. */
export function auditEventsPageQuery(
  organizationId: string | undefined,
  environment: IEnvironment | undefined,
  query: AuditEventsQuery
) {
  return queryOptions({
    queryKey: [QueryKeys.fetchAuditEvents, organizationId, query],
    queryFn: ({ signal }) => getAuditEvents(requireEnvironment(environment), query, signal),
    // A link with a filter the API doesn't take shows why at once, rather than after a few tries.
    retry: retryUnlessRefused,
    staleTime: AUDIT_EVENTS_PAGE_STALE_MS,
  });
}

/**
 * Reads a page of the audit log the way the list does and keeps it for the list, such as the page the drawer steps
 * into, so the list shows it without asking again.
 */
export function useReadAuditEventsPage(): (query: AuditEventsQuery) => Promise<IAuditEventsPage> {
  const queryClient = useQueryClient();
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();
  const organizationId = currentOrganization?._id;

  return useCallback(
    (query: AuditEventsQuery) =>
      queryClient.fetchQuery(auditEventsPageQuery(organizationId, currentEnvironment, query)),
    [queryClient, organizationId, currentEnvironment]
  );
}

/** One page of the organization's audit log; its previous page stays on screen while the next one loads. */
export function useFetchAuditEvents(query: AuditEventsQuery, { enabled = true }: { enabled?: boolean } = {}) {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();
  const organizationId = currentOrganization?._id;

  return useQuery({
    ...auditEventsPageQuery(organizationId, currentEnvironment, query),
    enabled: enabled && Boolean(currentEnvironment && currentOrganization),
    // Another organization's page never stands in: after a switch the list waits for the new organization's page.
    // A new function each render, so a page that is already standing in is checked again after a switch.
    placeholderData: (previousPage, previousQuery) =>
      previousQuery?.queryKey[1] === organizationId ? previousPage : undefined,
    // Only Refresh reads the list again: not the browser tab getting focus back, since each read also asks Clerk and
    // Svix what is gone.
    refetchOnWindowFocus: false,
    meta: IN_PLACE_ERRORS,
  });
}

/** What the audit log's Refresh reads again: the list, the open event, the Actor filter and the resource cards. */
const REFRESHED_QUERY_KEYS = [
  QueryKeys.fetchAuditEvents,
  QueryKeys.fetchAuditEvent,
  QueryKeys.fetchAuditActors,
  QueryKeys.fetchAuditResourceSummary,
];

/**
 * Reads an organization's audit log again, as its Refresh does: what is on screen at once, even while it counts as
 * fresh, and the rest the next time it shows. Other organizations' pages stay as they are.
 */
export async function refreshAuditLog(queryClient: QueryClient, organizationId: string | undefined): Promise<void> {
  await Promise.all(
    REFRESHED_QUERY_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key, organizationId] }))
  );
}

/** The audit log's Refresh, for the current organization. */
export function useRefreshAuditLog(): () => Promise<void> {
  const queryClient = useQueryClient();
  const { currentOrganization } = useAuth();
  const organizationId = currentOrganization?._id;

  return useCallback(() => refreshAuditLog(queryClient, organizationId), [queryClient, organizationId]);
}

/** How long an event read ahead for the drawer counts as fresh, so moving back and forth doesn't read it again. */
const PREFETCHED_EVENT_STALE_MS = 60 * 1000;

function auditEventQuery(environment: IEnvironment | undefined, organizationId: string | undefined, eventId: string) {
  return {
    queryKey: [QueryKeys.fetchAuditEvent, organizationId, eventId],
    queryFn: ({ signal }: { signal: AbortSignal }) => getAuditEvent(requireEnvironment(environment), eventId, signal),
    retry: false,
    // The drawer says what happened in place: that the event is gone, or a failure with Try again.
    meta: IN_PLACE_ERRORS,
  };
}

/**
 * One audit event, whole, for the drawer: the list's rows leave out what changed. An event read before shows at once
 * while it is read again.
 */
export function useFetchAuditEvent(eventId: string | null, { enabled = true }: { enabled?: boolean } = {}) {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();

  return useQuery({
    ...auditEventQuery(currentEnvironment, currentOrganization?._id, eventId ?? ''),
    enabled: enabled && Boolean(eventId && currentEnvironment && currentOrganization),
    refetchOnWindowFocus: false,
  });
}

/** Reads events ahead for the drawer, such as the rows above and below the open one, so stepping to them is instant. */
export function usePrefetchAuditEvents(eventIds: Array<string | undefined>) {
  const queryClient = useQueryClient();
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();
  const organizationId = currentOrganization?._id;
  const key = eventIds.filter(Boolean).join(',');
  // The events read ahead now, so a read the drawer moved away from can tell it's no longer needed.
  const wanted = useRef('');

  useEffect(() => {
    if (!currentEnvironment || !organizationId) {
      return;
    }

    wanted.current = key;
    const eventIdsAhead = key.split(',').filter(Boolean);

    for (const eventId of eventIdsAhead) {
      void queryClient.prefetchQuery({
        ...auditEventQuery(currentEnvironment, organizationId, eventId),
        staleTime: PREFETCHED_EVENT_STALE_MS,
      });
    }

    return () => {
      wanted.current = '';
      // Once the drawer moved on or closed, a read ahead that nothing shows stops. Checked a tick later, when the event
      // the drawer opened is already watched, so its read goes on.
      setTimeout(() => {
        const stillWanted = new Set(wanted.current.split(','));

        for (const eventId of eventIdsAhead) {
          const { queryKey } = auditEventQuery(currentEnvironment, organizationId, eventId);
          const read = queryClient.getQueryCache().find({ queryKey, exact: true });

          if (!stillWanted.has(eventId) && read?.state.fetchStatus === 'fetching' && read.getObserversCount() === 0) {
            void queryClient.cancelQueries({ queryKey, exact: true });
          }
        }
      });
    };
  }, [queryClient, currentEnvironment, organizationId, key]);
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

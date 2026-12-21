import { useOrganization } from '@clerk/react';
import { useEffect, useRef } from 'react';
import { updateExternalOrganization } from '@/api/organization';
import { useAuth } from '@/context/auth/hooks';
import { clearPendingOrganizationDomain, readPendingOrganizationDomain } from '@/utils/organization-domain';

/**
 * Saves the domain typed on the create-organization form once Novu has provisioned the organization.
 * It runs wherever a new organization can land (the path chooser, the agents setup, the CLI and connect returns),
 * so no route loses the edit. A failed save stays pending and is retried on the next page.
 */
export function useSavePendingOrganizationDomain() {
  const { organization: clerkOrganization } = useOrganization();
  const { currentOrganization } = useAuth();
  const isSavingRef = useRef(false);

  const externalOrganizationId = clerkOrganization?.id;
  const isProvisioned = Boolean(currentOrganization?._id);

  useEffect(() => {
    if (!externalOrganizationId || !isProvisioned || isSavingRef.current) return;

    const domain = readPendingOrganizationDomain(externalOrganizationId);

    if (!domain) return;

    isSavingRef.current = true;

    updateExternalOrganization({ domain })
      .then(() => {
        clearPendingOrganizationDomain();

        return clerkOrganization?.reload();
      })
      .catch(() => undefined)
      .finally(() => {
        isSavingRef.current = false;
      });
  }, [externalOrganizationId, isProvisioned, clerkOrganization]);
}

import type { AuditScopedReport } from '@novu/application-generic';
import type { EnvironmentEntity } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum, IAuditEventResource } from '@novu/shared';

/** The organization's connection to Vercel in the audit log, by the Vercel configuration it was installed with. */
export function vercelIntegrationResource(configurationId: string): IAuditEventResource {
  return { type: AuditResourceTypeEnum.VERCEL_INTEGRATION, id: configurationId, name: 'Vercel' };
}

/**
 * What a save of the organization's linked Vercel projects changed: the projects it linked and unlinked, named as
 * Vercel names them when Vercel said, and the environments whose keys Novu writes to the linked projects (Production's
 * to Vercel's production, each other environment's to preview and development), so the Environment filter finds the
 * event under each. A save that leaves the organization out unlinks every project and removes the connection. Nothing
 * is recorded for a save that links the same projects again. It never holds the access token or a key.
 */
export function vercelProjectLinksReport({
  configurationId,
  previousProjectIds,
  projectIds,
  projectNames,
  environments,
}: {
  configurationId: string;
  previousProjectIds: string[];
  /** `undefined` when the save left the organization out. */
  projectIds: string[] | undefined;
  projectNames: Map<string, string>;
  environments: Pick<EnvironmentEntity, '_id' | 'name'>[];
}): AuditScopedReport | undefined {
  const isDisconnected = projectIds === undefined;
  const previous = new Set(previousProjectIds);
  const next = new Set(projectIds ?? []);
  const linked = [...next].filter((id) => !previous.has(id));
  const unlinked = [...previous].filter((id) => !next.has(id));

  if (!isDisconnected && linked.length === 0 && unlinked.length === 0) {
    return undefined;
  }

  const named = (id: string) => {
    const name = projectNames.get(id);

    return name ? { id, name } : { id };
  };

  return {
    action: AuditActionEnum.VERCEL_PROJECTS_LINKED,
    resource: vercelIntegrationResource(configurationId),
    ...(environments.length > 0 ? { environmentIds: environments.map((environment) => String(environment._id)) } : {}),
    details: {
      ...(linked.length > 0 ? { linkedProjects: linked.map(named) } : {}),
      ...(unlinked.length > 0 ? { unlinkedProjects: unlinked.map(named) } : {}),
      ...(isDisconnected ? { disconnected: true } : {}),
      ...(environments.length > 0
        ? {
            environments: Object.fromEntries(
              environments.map((environment) => [String(environment._id), environment.name])
            ),
          }
        : {}),
    },
  };
}

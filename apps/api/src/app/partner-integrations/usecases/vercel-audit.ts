import type { AuditScopedReport } from '@novu/application-generic';
import type { EnvironmentEntity } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum, IAuditEventResource } from '@novu/shared';

/** The organization's connection to Vercel in the audit log, by the Vercel configuration it was installed with. */
export function vercelIntegrationResource(configurationId: string): IAuditEventResource {
  return { type: AuditResourceTypeEnum.VERCEL_INTEGRATION, id: configurationId, name: 'Vercel' };
}

/**
 * What a save of the organization's linked Vercel projects changed, as one report per kind of change, all from the
 * same request: the projects that got Novu's keys (`vercel.projects_linked`) and the projects whose keys Novu removed
 * (`vercel.projects_unlinked`), named as Vercel names them when Vercel said. Each also names the environments whose keys
 * Novu writes to the linked projects (Production's to Vercel's production, each other environment's to preview and
 * development), so the Environment filter finds it under each. A save that leaves the organization out removes the
 * connection after unlinking every project, and records only `vercel.disconnected`, which lists those projects. A save
 * that links the same projects again records nothing. No report holds the access token or a key.
 */
export function vercelProjectLinksReports({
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
}): AuditScopedReport[] {
  const resource = vercelIntegrationResource(configurationId);
  const previous = new Set(previousProjectIds);
  const next = new Set(projectIds ?? []);
  const named = (id: string) => {
    const name = projectNames.get(id);

    return name ? { id, name } : { id };
  };
  const unlinked = [...previous].filter((id) => !next.has(id)).map(named);

  if (projectIds === undefined) {
    return [
      {
        action: AuditActionEnum.VERCEL_DISCONNECTED,
        resource,
        ...(unlinked.length > 0 ? { details: { unlinkedProjects: unlinked } } : {}),
      },
    ];
  }

  const linked = [...next].filter((id) => !previous.has(id)).map(named);
  const touched =
    environments.length > 0
      ? {
          environmentIds: environments.map((environment) => String(environment._id)),
          environments: Object.fromEntries(
            environments.map((environment) => [String(environment._id), environment.name])
          ),
        }
      : undefined;
  const reportOf = (action: AuditActionEnum, key: string, projects: Array<{ id: string; name?: string }>) => ({
    action,
    resource,
    ...(touched ? { environmentIds: touched.environmentIds } : {}),
    details: { [key]: projects, ...(touched ? { environments: touched.environments } : {}) },
  });

  return [
    ...(unlinked.length > 0 ? [reportOf(AuditActionEnum.VERCEL_PROJECTS_UNLINKED, 'unlinkedProjects', unlinked)] : []),
    ...(linked.length > 0 ? [reportOf(AuditActionEnum.VERCEL_PROJECTS_LINKED, 'linkedProjects', linked)] : []),
  ];
}

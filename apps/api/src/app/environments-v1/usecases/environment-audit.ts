import type { EnvironmentEntity } from '@novu/dal';
import { AuditResourceTypeEnum, IAuditEventResource } from '@novu/shared';

/** An environment in the audit log, named as the dashboard names it. */
export function environmentResource(
  environment: Pick<EnvironmentEntity, '_id' | 'name'> & { identifier?: string }
): IAuditEventResource {
  return {
    type: AuditResourceTypeEnum.ENVIRONMENT,
    id: environment._id,
    ...(environment.identifier ? { identifier: environment.identifier } : {}),
    name: environment.name,
  };
}

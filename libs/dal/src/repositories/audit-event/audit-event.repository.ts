import { Injectable } from '@nestjs/common';
import { EnforceEnvOrOrgIds } from '../../types';
import { BaseRepositoryV2 } from '../base-repository-v2';
import { AuditEventDBModel, AuditEventEntity } from './audit-event.entity';
import { AuditEvent } from './audit-event.schema';

@Injectable()
export class AuditEventRepository extends BaseRepositoryV2<AuditEventDBModel, AuditEventEntity, EnforceEnvOrOrgIds> {
  constructor() {
    super(AuditEvent, AuditEventEntity);
  }

  /** The newest event of one action about one resource: the row a save may merge into. */
  async findLatestForResource(params: {
    organizationId: string;
    environmentId?: string;
    action: string;
    resourceId: string;
  }): Promise<AuditEventEntity | null> {
    return this.findOne(
      {
        _organizationId: params.organizationId,
        ...(params.environmentId ? { _environmentId: params.environmentId } : {}),
        action: params.action,
        'resource.id': params.resourceId,
      },
      '*',
      { query: { sort: { occurredAt: -1 } } }
    );
  }
}

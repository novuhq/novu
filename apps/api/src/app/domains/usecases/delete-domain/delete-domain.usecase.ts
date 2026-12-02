import { Injectable } from '@nestjs/common';
import { AuditLogService } from '@novu/application-generic';
import { DomainRepository, DomainRouteRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';

import { resolveDomainName } from '../domain-route.utils';
import { DeleteDomainCommand } from './delete-domain.command';

@Injectable()
export class DeleteDomain {
  constructor(
    private readonly domainRepository: DomainRepository,
    private readonly domainRouteRepository: DomainRouteRepository,
    private readonly auditLogService: AuditLogService
  ) {}

  async execute(command: DeleteDomainCommand): Promise<void> {
    const domain = await resolveDomainName({
      domainRepository: this.domainRepository,
      domain: command.domain,
      environmentId: command.environmentId,
      organizationId: command.organizationId,
    });

    await this.domainRepository.delete({
      _id: domain._id,
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
    });

    // Its routes go with it: one deleted domain, not a row per route. Recorded once the domain is gone, so a route
    // cleanup below that fails can't hide the deletion.
    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.DOMAIN_DELETED,
      environmentId: command.environmentId,
      resource: { type: AuditResourceTypeEnum.DOMAIN, id: domain._id, name: domain.name },
    }));

    await this.domainRouteRepository.delete({
      _domainId: domain._id,
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
    });
  }
}

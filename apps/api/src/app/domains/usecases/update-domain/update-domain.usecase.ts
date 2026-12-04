import { Injectable } from '@nestjs/common';
import { AuditLogService } from '@novu/application-generic';
import { DomainRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';

import { DomainResponseDto } from '../../dtos/domain-response.dto';
import { toDomainResponse } from '../../mappers/domain-response.mapper';
import { buildExpectedDnsRecords } from '../../utils/dns-records';
import { resolveDomainName } from '../domain-route.utils';
import { UpdateDomainCommand } from './update-domain.command';

@Injectable()
export class UpdateDomain {
  constructor(
    private readonly domainRepository: DomainRepository,
    private readonly auditLogService: AuditLogService
  ) {}

  async execute(command: UpdateDomainCommand): Promise<DomainResponseDto> {
    const domain = await resolveDomainName({
      domainRepository: this.domainRepository,
      domain: command.domain,
      environmentId: command.environmentId,
      organizationId: command.organizationId,
    });

    if (command.data === undefined) {
      return {
        ...toDomainResponse(domain),
        expectedDnsRecords: buildExpectedDnsRecords(domain.name),
      };
    }

    const updated = await this.domainRepository.findOneAndUpdate(
      {
        _id: domain._id,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      { $set: { data: command.data } },
      { new: true }
    );

    if (!updated) {
      return {
        ...toDomainResponse(domain),
        expectedDnsRecords: buildExpectedDnsRecords(domain.name),
      };
    }

    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.DOMAIN_UPDATED,
      environmentId: command.environmentId,
      resource: { type: AuditResourceTypeEnum.DOMAIN, id: updated._id, name: updated.name },
      before: { data: domain.data },
      after: { data: updated.data },
    }));

    return {
      ...toDomainResponse(updated),
      expectedDnsRecords: buildExpectedDnsRecords(updated.name),
    };
  }
}

import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import {
  AuditLogService,
  getConfiguredSharedInboxDomains,
  isAgentSharedInboxEnabled,
  ResourceValidatorService,
} from '@novu/application-generic';
import { DomainEntity, DomainRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum, DomainStatusEnum } from '@novu/shared';

import { DomainResponseDto } from '../../dtos/domain-response.dto';
import { toDomainResponse } from '../../mappers/domain-response.mapper';
import { detectDnsProvider } from '../../utils/dns-provider';
import { buildExpectedDnsRecords } from '../../utils/dns-records';
import { CreateDomainCommand } from './create-domain.command';

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}

@Injectable()
export class CreateDomain {
  constructor(
    private readonly domainRepository: DomainRepository,
    private readonly resourceValidatorService: ResourceValidatorService,
    private readonly auditLogService: AuditLogService
  ) {}

  async execute(command: CreateDomainCommand): Promise<DomainResponseDto> {
    // Both checks count the same domains: the plan entitlement (402/409) runs
    // first so its errors take precedence over the global anti-abuse cap.
    await this.resourceValidatorService.validateCustomEmailDomainsLimit(command.organizationId);
    await this.resourceValidatorService.validateDomainsLimit(command.organizationId);
    const name = command.name.toLowerCase();

    if (isAgentSharedInboxEnabled() && getConfiguredSharedInboxDomains().includes(name)) {
      throw new BadRequestException(
        `The domain "${name}" is reserved for Novu's shared agent inbox and cannot be claimed.`
      );
    }

    const existing = await this.domainRepository.findByName(name);

    if (existing) {
      throw new ConflictException(`A domain with name "${name}" already exists.`);
    }

    const dnsProvider = await detectDnsProvider(name);

    let domain: DomainEntity;

    try {
      domain = await this.domainRepository.create({
        name,
        status: DomainStatusEnum.PENDING,
        mxRecordConfigured: false,
        dnsProvider: dnsProvider ?? undefined,
        ...(command.data !== undefined ? { data: command.data } : {}),
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      });
    } catch (err: unknown) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException(`A domain with name "${name}" already exists.`);
      }

      throw err;
    }

    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.DOMAIN_CREATED,
      environmentId: command.environmentId,
      resource: { type: AuditResourceTypeEnum.DOMAIN, id: domain._id, name: domain.name },
    }));

    return {
      ...toDomainResponse(domain),
      expectedDnsRecords: buildExpectedDnsRecords(domain.name),
    };
  }
}

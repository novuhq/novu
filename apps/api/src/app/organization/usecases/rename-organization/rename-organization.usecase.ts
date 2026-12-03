import { Injectable } from '@nestjs/common';
import { AuditLogService } from '@novu/application-generic';
import { CommunityOrganizationRepository, OrganizationRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { RenameOrganizationCommand } from './rename-organization-command';

/**
 * Renames the organization and records it, with the old name read from Novu's own copy. On Cloud the name lives in
 * Clerk, whose webhook then reports the rename as made by Novu's own server: it records nothing for it, and brings
 * the copy up to date in the order Clerk reports changes.
 */
@Injectable()
export class RenameOrganization {
  constructor(
    private organizationRepository: OrganizationRepository,
    private communityOrganizationRepository: CommunityOrganizationRepository,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: RenameOrganizationCommand) {
    const payload = {
      name: command.name,
    };

    const audit = await this.auditLogService.forOrganization(command.id);
    // Read from the primary, so a rename right after another one shows the name it replaced.
    const organization = await audit.read(() =>
      this.communityOrganizationRepository.findOne({ _id: command.id }, 'name', { readPreference: 'primary' })
    );
    await this.organizationRepository.renameOrganization(command.id, payload);

    await audit.record({
      action: AuditActionEnum.ORGANIZATION_UPDATED,
      resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: command.id, name: payload.name },
      before: { name: organization?.name },
      after: payload,
    });

    return payload;
  }
}

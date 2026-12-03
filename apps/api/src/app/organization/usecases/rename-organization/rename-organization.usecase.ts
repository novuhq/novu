import { Injectable } from '@nestjs/common';
import { AuditLogService } from '@novu/application-generic';
import { CommunityOrganizationRepository, OrganizationRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { RenameOrganizationCommand } from './rename-organization-command';

/**
 * Renames the organization and records it, with the old name read from Novu's own copy. On Cloud the name lives in
 * Clerk, so where audit logs are on this use case also brings that copy up to date: the change Clerk's webhook
 * reports next then shows no new name, and isn't recorded as a second rename.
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

    await audit.record(async () => {
      await this.communityOrganizationRepository.update({ _id: command.id }, { $set: { name: payload.name } });

      return {
        action: AuditActionEnum.ORGANIZATION_UPDATED,
        resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: command.id, name: payload.name },
        before: { name: organization?.name },
        after: payload,
      };
    });

    return payload;
  }
}

import { Injectable } from '@nestjs/common';
import { AuditLogService } from '@novu/application-generic';
import { CommunityOrganizationRepository, OrganizationEntity, OrganizationRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum, isClerkEnabled } from '@novu/shared';
import { RenameOrganizationCommand } from './rename-organization-command';

/**
 * Renames the organization and records it, with the name it had just before. On Cloud the name lives in Clerk, whose
 * webhook then reports the rename as made by Novu's own server: it records nothing for it, and brings Novu's own copy
 * of the name up to date in the order Clerk reports changes.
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
    const organization = await audit.read(() => this.findCurrentName(command.id));
    await this.organizationRepository.renameOrganization(command.id, payload);

    await audit.record({
      action: AuditActionEnum.ORGANIZATION_UPDATED,
      resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: command.id, name: payload.name },
      before: { name: organization?.name },
      after: payload,
    });

    return payload;
  }

  /**
   * The name as it is now, so a rename right after another one shows the name it replaced. On Cloud that is Clerk's:
   * Novu's own copy catches up only when Clerk's webhook arrives. Elsewhere it is Novu's own, read from the primary.
   */
  private findCurrentName(organizationId: string): Promise<OrganizationEntity | null> {
    if (isClerkEnabled()) {
      return this.organizationRepository.findById(organizationId);
    }

    return this.communityOrganizationRepository.findOne({ _id: organizationId }, 'name', {
      readPreference: 'primary',
    });
  }
}

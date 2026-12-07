import { Injectable } from '@nestjs/common';
import { AuditLogService } from '@novu/application-generic';
import { CommunityOrganizationRepository, OrganizationRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { UpdateBrandingDetailsCommand } from './update-branding-details.command';

@Injectable()
export class UpdateBrandingDetails {
  constructor(
    private organizationRepository: OrganizationRepository,
    private communityOrganizationRepository: CommunityOrganizationRepository,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: UpdateBrandingDetailsCommand) {
    const payload = {
      color: command.color,
      logo: command.logo,
      fontColor: command.fontColor,
      contentBackground: command.contentBackground,
      fontFamily: command.fontFamily,
    };

    /*
     * Read only while audit logs are on, from the primary, so a save right after another one shows the branding it
     * replaced. Branding lives in Novu's own database on every edition, so this never calls Clerk.
     */
    const audit = await this.auditLogService.forOrganization(command.id);
    const organization = await audit.read(() =>
      this.communityOrganizationRepository.findOne({ _id: command.id }, 'name branding', { readPreference: 'primary' })
    );
    await this.organizationRepository.updateBrandingDetails(command.id, payload);

    await audit.record({
      action: AuditActionEnum.ORGANIZATION_UPDATED,
      resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: command.id, name: organization?.name },
      before: { branding: organization?.branding ?? {} },
      after: { branding: payload },
    });

    return payload;
  }
}

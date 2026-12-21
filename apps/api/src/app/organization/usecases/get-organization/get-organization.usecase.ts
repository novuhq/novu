import { Injectable } from '@nestjs/common';
import { OrganizationRepository } from '@novu/dal';
import { toOrganizationResponse } from '../../utils/organization-response';
import { GetOrganizationCommand } from './get-organization.command';

@Injectable()
export class GetOrganization {
  constructor(private readonly organizationRepository: OrganizationRepository) {}

  async execute(command: GetOrganizationCommand) {
    const organization = await this.organizationRepository.findById(command.id);

    return organization ? toOrganizationResponse(organization) : organization;
  }
}

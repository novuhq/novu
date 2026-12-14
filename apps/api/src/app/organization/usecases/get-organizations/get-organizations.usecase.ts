import { Injectable, Scope } from '@nestjs/common';
import { OrganizationRepository } from '@novu/dal';
import { toOrganizationResponse } from '../../utils/organization-response';
import { GetOrganizationsCommand } from './get-organizations.command';

@Injectable({
  scope: Scope.REQUEST,
})
export class GetOrganizations {
  constructor(private readonly organizationRepository: OrganizationRepository) {}

  async execute(command: GetOrganizationsCommand) {
    const organizations = await this.organizationRepository.findUserActiveOrganizations(command.userId);

    return organizations.map(toOrganizationResponse);
  }
}

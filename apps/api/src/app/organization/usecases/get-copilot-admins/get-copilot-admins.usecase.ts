import { Injectable } from '@nestjs/common';
import { MemberRepository } from '@novu/dal';
import { CopilotAdminsDto } from '../../dtos/copilot-settings.dto';
import { GetCopilotAdminsCommand } from './get-copilot-admins.command';

/** How many members can turn Copilot on, so members who can't are told how many admins can. */
@Injectable()
export class GetCopilotAdmins {
  constructor(private memberRepository: MemberRepository) {}

  async execute(command: GetCopilotAdminsCommand): Promise<CopilotAdminsDto> {
    const admins = await this.memberRepository.getOrganizationAdmins(command.organizationId);

    return { count: admins.length };
  }
}

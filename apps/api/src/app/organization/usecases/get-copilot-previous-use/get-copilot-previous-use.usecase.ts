import { Injectable } from '@nestjs/common';
import { AiChatRepository } from '@novu/dal';
import { CopilotPreviousUseDto } from '../../dtos/copilot-settings.dto';
import { GetCopilotPreviousUseCommand } from './get-copilot-previous-use.command';

/**
 * Whether the member chatted with the previous Copilot (the workflow editor's, which saved a chat per workflow) in this
 * organization, so the new one tells them it changed instead of greeting them as new.
 */
@Injectable()
export class GetCopilotPreviousUse {
  constructor(private aiChatRepository: AiChatRepository) {}

  async execute(command: GetCopilotPreviousUseCommand): Promise<CopilotPreviousUseDto> {
    const chat = await this.aiChatRepository.findOne(
      { _organizationId: command.organizationId, _userId: command.userId },
      '_id'
    );

    return { hasUsedPreviousCopilot: !!chat };
  }
}

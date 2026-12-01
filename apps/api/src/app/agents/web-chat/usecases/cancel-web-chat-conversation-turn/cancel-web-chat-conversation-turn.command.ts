import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

import { EnvironmentWithSubscriber } from '../../../../shared/commands/project.command';

export class CancelWebChatConversationTurnCommand extends EnvironmentWithSubscriber {
  @IsString()
  @IsNotEmpty()
  conversationIdentifier: string;

  /** The client's agent identifier; when set, it must be the conversation's agent. */
  @IsOptional()
  @IsString()
  agentIdentifier?: string;

  /** A token session: the customer's server signed `contextKeys`. */
  @IsBoolean()
  contextVerified: boolean;
}

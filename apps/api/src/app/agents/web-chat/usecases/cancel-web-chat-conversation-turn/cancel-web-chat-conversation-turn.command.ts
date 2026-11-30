import type { ContextPayload } from '@novu/shared';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

import { EnvironmentWithSubscriber } from '../../../../shared/commands/project.command';

export class CancelWebChatConversationTurnCommand extends EnvironmentWithSubscriber {
  @IsString()
  @IsNotEmpty()
  conversationIdentifier: string;

  /** The client's agent identifier; when set, it must be the conversation's agent. */
  @IsOptional()
  @IsString()
  agentIdentifier?: string;

  /** The context a subscriber token signed; `null` for a session not started with a token. */
  @IsOptional()
  signedContext: ContextPayload | null;
}

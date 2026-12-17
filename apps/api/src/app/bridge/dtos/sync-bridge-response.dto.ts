import { NotificationTemplateEntity } from '@novu/dal';

export class SyncedAgentDto {
  agentId: string;
}

export class SyncBridgeResponseDto {
  data: NotificationTemplateEntity[];
  agents: SyncedAgentDto[];
}

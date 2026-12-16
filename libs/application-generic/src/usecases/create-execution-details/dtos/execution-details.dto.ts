import { ApiProperty } from '@nestjs/swagger';
import { ExecutionDetailsEntity } from '@novu/dal';
import { createSensitiveFieldMatcher, filterSensitiveFields } from '@novu/shared';

import { CreateExecutionDetailsCommand } from '../create-execution-details.command';

export class CreateExecutionDetailsResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  createdAt: string;
}

/**
 * The entity stored for a command, whose `raw` is also what the step's trace writes. A run's sensitive fields are
 * filtered out of `raw` here, and the list itself is left out.
 */
export const mapExecutionDetailsCommandToEntity = (
  command: CreateExecutionDetailsCommand
): Omit<ExecutionDetailsEntity, '_id' | 'createdAt'> => {
  const {
    jobId: _jobId,
    environmentId: _environmentId,
    organizationId: _organizationId,
    subscriberId: _subscriberId,
    notificationId: _notificationId,
    notificationTemplateId: _notificationTemplateId,
    messageId: _messageId,
    workflowRunIdentifier: _workflowRunIdentifier,
    sensitiveFields,
    raw,
    ...nonUnderscoredFields
  } = command;

  return {
    _jobId: _jobId as string,
    _environmentId,
    _organizationId,
    _subscriberId,
    _notificationId,
    _notificationTemplateId: _notificationTemplateId as string,
    _messageId,
    ...nonUnderscoredFields,
    raw: sensitiveFields?.length ? filterSensitiveFields(raw, createSensitiveFieldMatcher(sensitiveFields)) : raw,
  };
};

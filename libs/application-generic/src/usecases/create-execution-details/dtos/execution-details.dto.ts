import { ApiProperty } from '@nestjs/swagger';
import { ExecutionDetailsEntity } from '@novu/dal';
import {
  createSensitiveFieldMatcher,
  FILTERED_VALUE,
  filterWithSensitiveFields,
  findSensitiveFieldInPath,
  MAX_SENSITIVE_FIELD_DEPTH,
} from '@novu/shared';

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
    raw: filterConditionValues(filterWithSensitiveFields(raw, sensitiveFields), sensitiveFields),
  };
};

/**
 * `raw` with `[filtered]` as the `actual` value of each condition whose `field` matches. A step condition is stored as
 * `{ field: 'otp', actual: '123456' }` (`FilterProcessingDetails`), so the key filter never sees the field's name next
 * to its value.
 */
function filterConditionValues<T extends string | null | undefined>(raw: T, words: string[] | undefined): T {
  if (!raw || !words?.length || !raw.includes('"actual"')) {
    return raw;
  }

  let parsed: Json;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return raw;
  }

  const matcher = createSensitiveFieldMatcher(words);
  let changed = false;
  const visit = (value: Json, depth: number): Json => {
    if (depth > MAX_SENSITIVE_FIELD_DEPTH || typeof value !== 'object' || value === null) {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map((item) => visit(item, depth + 1));
    }

    const { field } = value;
    const isMatchingCondition =
      typeof field === 'string' &&
      'actual' in value &&
      value.actual !== FILTERED_VALUE &&
      !!findSensitiveFieldInPath(field.split('.'), matcher);
    changed ||= isMatchingCondition;

    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        isMatchingCondition && key === 'actual' ? FILTERED_VALUE : visit(item, depth + 1),
      ])
    );
  };
  const filtered = visit(parsed, 0);

  return (changed ? JSON.stringify(filtered) : raw) as T;
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

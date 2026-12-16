import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RedactionNoteDto, StepRunStatus } from '@novu/application-generic';
import { ExecutionDetailsStatusEnum } from '@novu/shared';
import { Type } from 'class-transformer';
import { IsDate, IsEnum, IsIn, IsObject, IsOptional, IsString } from 'class-validator';
import { DigestMetadataDto } from '../../notifications/dtos/activities-response.dto';

import { GetWorkflowRunResponseBaseDto } from './shared.dto';

export class StepExecutionDetailDto {
  @ApiProperty({ description: 'Unique identifier of the execution detail' })
  @IsString()
  _id: string;

  @ApiPropertyOptional({ description: 'Creation time of the execution detail' })
  @IsOptional()
  @IsString()
  createdAt?: string;

  @ApiProperty({
    enum: [...Object.values(ExecutionDetailsStatusEnum)],
    enumName: 'ExecutionDetailsStatusEnum',
    description: 'Status of the execution detail',
  })
  @IsEnum(ExecutionDetailsStatusEnum)
  status: ExecutionDetailsStatusEnum;

  @ApiProperty({ description: 'Detailed information about the execution' })
  @IsString()
  detail: string;

  @ApiPropertyOptional({ description: 'Provider identifier' })
  @IsOptional()
  @IsString()
  providerId?: string;

  @ApiPropertyOptional({
    description:
      'Raw data of the execution. Left out for API key and OAuth requests, since it can hold provider credentials.',
  })
  @IsOptional()
  @IsString()
  raw?: string | null;

  @ApiPropertyOptional({ description: 'Event type of the trace, e.g. topic_subscription_preference_evaluation' })
  @IsOptional()
  @IsString()
  eventType?: string;
}

export class StepRunDto {
  @ApiProperty({ description: 'Step run identifier' })
  @IsString()
  stepRunId: string;

  @ApiProperty({ description: 'Step identifier' })
  @IsString()
  stepId: string;

  @ApiProperty({ description: 'Step type' })
  @IsString()
  stepType: string;

  @ApiPropertyOptional({ description: 'Provider identifier' })
  @IsOptional()
  @IsString()
  providerId?: string;

  @ApiProperty({
    description: 'Step status',
    enum: ['pending', 'queued', 'running', 'completed', 'failed', 'delayed', 'canceled', 'merged', 'skipped'],
  })
  @IsIn([
    'pending',
    'queued',
    'running',
    'completed',
    'failed',
    'delayed',
    'canceled',
    'merged',
    'skipped',
  ] satisfies StepRunStatus[])
  status: StepRunStatus;

  @ApiPropertyOptional({
    description: 'Error code recorded when the step failed, e.g. send_message_failed or job_failed',
  })
  @IsOptional()
  @IsString()
  errorCode?: string;

  @ApiPropertyOptional({ description: 'Error message recorded when the step failed' })
  @IsOptional()
  @IsString()
  errorMessage?: string;

  @ApiProperty({ description: 'Creation timestamp' })
  @IsDate()
  createdAt: Date;

  @ApiProperty({ description: 'Update timestamp' })
  @IsDate()
  updatedAt: Date;

  @ApiProperty({ description: 'Execution details', type: [StepExecutionDetailDto] })
  @Type(() => StepExecutionDetailDto)
  executionDetails: StepExecutionDetailDto[];

  @ApiPropertyOptional({
    description: 'Optional digest for the job, including metadata and events',
    type: DigestMetadataDto,
  })
  digest?: DigestMetadataDto;

  @ApiPropertyOptional({
    description: 'The number of times the digest/delay job has been extended to align with the subscribers schedule',
    type: Number,
  })
  scheduleExtensionsCount?: number;
}

export class GetWorkflowRunResponseDto extends GetWorkflowRunResponseBaseDto {
  @ApiProperty({ description: 'Step runs', type: [StepRunDto] })
  @Type(() => StepRunDto)
  steps: StepRunDto[];

  @ApiProperty({ description: 'Trigger payload', type: 'object', additionalProperties: true })
  @IsObject()
  payload: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Trigger overrides passed to the original workflow trigger',
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  overrides?: Record<string, unknown>;

  @ApiPropertyOptional({ type: RedactionNoteDto, description: 'Present when values were hidden or filtered.' })
  redaction?: RedactionNoteDto;
}

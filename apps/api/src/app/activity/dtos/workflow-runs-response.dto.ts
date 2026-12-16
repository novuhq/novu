import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RedactionNoteDto, StepRunStatus } from '@novu/application-generic';
import { Type } from 'class-transformer';
import { IsIn, IsObject, IsOptional, IsString } from 'class-validator';
import { GetWorkflowRunResponseBaseDto } from './shared.dto';

export class WorkflowRunStepsDetailsDto {
  @ApiProperty({ description: 'Step run identifier' })
  @IsString()
  id: string;

  @ApiProperty({ description: 'Step identifier' })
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
}

export class GetWorkflowRunsDto extends GetWorkflowRunResponseBaseDto {
  @ApiProperty({ description: 'Workflow run steps', type: [WorkflowRunStepsDetailsDto] })
  @Type(() => WorkflowRunStepsDetailsDto)
  steps: WorkflowRunStepsDetailsDto[];

  @ApiPropertyOptional({ type: RedactionNoteDto, description: 'Present when values were hidden or filtered.' })
  redaction?: RedactionNoteDto;
}

export class GetWorkflowRunsResponseDto {
  @ApiProperty({ description: 'Workflow runs data', type: [GetWorkflowRunsDto] })
  @Type(() => GetWorkflowRunsDto)
  data: GetWorkflowRunsDto[];

  @ApiPropertyOptional({ description: 'Next cursor for pagination' })
  @IsOptional()
  @IsString()
  next: string | null;

  @ApiPropertyOptional({ description: 'Previous cursor for pagination' })
  @IsOptional()
  @IsString()
  previous: string | null;
}

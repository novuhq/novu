import { ApiHideProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ExecutionDetailsResponseDto, RedactionNoteDto } from '@novu/application-generic';

/** An execution detail as `GET /v1/execution-details` returns it: the stored record, with its raw data. */
export class ExecutionDetailsWithRawResponseDto extends ExecutionDetailsResponseDto {
  @ApiPropertyOptional({
    description:
      'Raw data of the execution. Left out for API key and OAuth requests, since it can hold provider credentials.',
    type: String,
    nullable: true,
  })
  raw?: string | null;

  @ApiPropertyOptional({ description: 'Status of the provider webhook for this execution' })
  webhookStatus?: string;

  @ApiPropertyOptional({ description: 'Last update time of the execution detail' })
  updatedAt?: string;

  /** The stored record's document version, which the route returns as it is. */
  @ApiHideProperty()
  __v?: number;

  @ApiPropertyOptional({ type: RedactionNoteDto, description: 'Present when values were hidden or filtered.' })
  redaction?: RedactionNoteDto;
}

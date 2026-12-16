import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { RedactionFilteredField, RedactionNote } from '@novu/shared';

export class RedactionFilteredFieldDto implements RedactionFilteredField {
  @ApiProperty({ description: 'Path of the value Filter replaced, from the root of the item.', example: 'payload.otp' })
  path: string;

  @ApiProperty({ description: 'The sensitive field entry the key matched.', example: 'otp' })
  word: string;
}

/**
 * What changed in a response item before it reached the caller. Response DTOs carry it as an optional `redaction`
 * field: `@RedactionNoteProperty() redaction?: RedactionNoteDto;`.
 */
export class RedactionNoteDto implements RedactionNote {
  @ApiProperty({
    type: [String],
    description:
      'Paths of the single values hidden from your role, which read "••••••". Keys and array indexes are joined with dots.',
    example: ['subscriber.email'],
  })
  hidden: string[];

  @ApiProperty({
    type: [String],
    description: 'Paths of the objects hidden from your role whole: every value inside reads "••••••", the keys stay.',
    example: ['payload'],
  })
  wholeBlocks: string[];

  @ApiProperty({
    type: [RedactionFilteredFieldDto],
    description: 'Values replaced before Novu kept them, because their key matched a sensitive field.',
  })
  filtered: RedactionFilteredFieldDto[];
}

/** Documents a response DTO's optional `redaction` field: `@RedactionNoteProperty() redaction?: RedactionNoteDto;`. */
export function RedactionNoteProperty(): PropertyDecorator {
  return ApiPropertyOptional({ type: RedactionNoteDto, description: 'Present when values were hidden or filtered.' });
}

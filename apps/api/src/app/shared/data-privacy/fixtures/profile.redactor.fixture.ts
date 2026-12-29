import { defineRedactor, RedactionNoteDto } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';

/** A response DTO with customer data, for the route check's fixtures. */
export class FixtureProfileDto {
  subscriberId: string;
  email?: string;
  redaction?: RedactionNoteDto;
}

export const FixtureProfileRedactor = defineRedactor<FixtureProfileDto>(
  { subscriberId: 'visible', email: DataClassEnum.SUBSCRIBER_PROFILE },
  'FixtureProfileDto'
);

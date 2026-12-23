import { ApiProperty } from '@nestjs/swagger';

export class NextStepSignalsResponseDto {
  @ApiProperty({
    type: Boolean,
    description: 'Whether the API accepted a trigger made with the secret key of the environment.',
  })
  triggeredWithSecretKey: boolean;
}

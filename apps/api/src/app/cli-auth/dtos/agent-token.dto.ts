import { ApiProperty } from '@nestjs/swagger';
import type { CreateAgentTokenResponse } from '@novu/shared';

export class CreateAgentTokenResponseDto implements CreateAgentTokenResponse {
  @ApiProperty({ type: String, description: 'Sent as `Authorization: Agent <accessToken>`.' })
  accessToken: string;

  @ApiProperty({ type: String, description: 'When the token stops working (ISO date).' })
  accessTokenExpiresAt: string;

  @ApiProperty({ type: String, description: 'The Development environment the token acts in.' })
  environmentId: string;

  @ApiProperty({ type: String })
  organizationId: string;
}

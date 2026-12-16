import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  ApproveCliDeviceSessionRequest,
  CliAgentDeviceSessionResponse,
  CreateCliDeviceSessionResponse,
} from '@novu/shared';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateCliDeviceSessionRequestDto {
  @ApiProperty({
    type: String,
    required: false,
    description: 'CLI surface identifier (e.g. novu-wizard, novu-connect) for dashboard copy.',
  })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiProperty({
    type: String,
    required: false,
    description:
      'Name of the computer the CLI runs on, shown on the page that approves the session (human login, agent setup).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  machineName?: string;
}

export class CreateCliDeviceSessionResponseDto implements CreateCliDeviceSessionResponse {
  @ApiProperty({ type: String, description: 'Opaque device code the CLI polls until authorization completes.' })
  deviceCode: string;

  @ApiProperty({ type: Number, description: 'Seconds until this device session expires.' })
  expiresIn: number;

  @ApiProperty({ type: Number, description: 'Minimum seconds the CLI should wait between poll requests.' })
  interval: number;

  @ApiPropertyOptional({
    type: String,
    description: 'Page where the session is approved, for CLIs that are not approved on the dashboard (human login).',
  })
  verificationUrl?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Short code the verification page shows, to compare with the terminal before approving (human login).',
  })
  userCode?: string;
}

export class CliDeviceSessionPollResponseDto {
  @ApiProperty({ enum: ['pending', 'approved', 'expired', 'denied'] })
  status: 'pending' | 'approved' | 'expired' | 'denied';

  @ApiProperty({ type: Number, required: false })
  expiresIn?: number;

  @ApiProperty({ type: Number, required: false })
  interval?: number;

  @ApiProperty({ type: String, required: false })
  apiKey?: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'Short-lived token an agent setup session gets in place of an API key.',
  })
  accessToken?: string;

  @ApiProperty({ type: String, required: false, description: 'When the access token stops working (ISO date).' })
  accessTokenExpiresAt?: string;

  @ApiProperty({ type: String, required: false })
  environmentId?: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  environmentSlug?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  environmentName?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  organizationId?: string | null;

  @ApiProperty({ type: Object, required: false, nullable: true })
  user?: {
    id: string;
    email?: string | null;
    firstName?: string | null;
    lastName?: string | null;
  } | null;
}

export class ApproveCliDeviceSessionRequestDto implements ApproveCliDeviceSessionRequest {
  @ApiProperty({ type: String, description: 'Novu API key for the selected environment.' })
  @IsString()
  @IsNotEmpty()
  apiKey: string;

  @ApiProperty({ type: String, description: 'Selected environment id.' })
  @IsString()
  @IsNotEmpty()
  environmentId: string;
}

export class CliAgentDeviceSessionResponseDto implements CliAgentDeviceSessionResponse {
  @ApiPropertyOptional({ type: String, description: 'Name of the computer the agent runs on, as its CLI reported it.' })
  machineName?: string;
}

export class ApproveCliDeviceSessionResponseDto {
  @ApiProperty({ type: Boolean })
  ok: boolean;
}

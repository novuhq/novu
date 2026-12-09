import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

const LOCKED_AT_DESCRIPTION =
  'When the environment was locked to signed subscriber tokens: a Production environment created with them required. Only Novu support can turn it off.';

export class UpdateSubscriberTokensSettingRequestDto {
  @ApiProperty({ type: Boolean, description: 'Require a signed subscriber token for every subscriber session' })
  @IsBoolean()
  required: boolean;
}

export class SubscriberTokensSettingResponseDto {
  @ApiProperty({ type: Boolean })
  required: boolean;

  @ApiPropertyOptional({ type: Date, description: 'When the environment started requiring signed subscriber tokens' })
  requiredAt?: Date;

  @ApiPropertyOptional({ type: Date, description: LOCKED_AT_DESCRIPTION })
  lockedAt?: Date;
}

export class SubscriberTokensSettingsDto {
  @ApiProperty({ type: Date, description: 'When the environment started requiring signed subscriber tokens' })
  requiredAt: Date;

  @ApiPropertyOptional({ type: Date, description: LOCKED_AT_DESCRIPTION })
  lockedAt?: Date;
}

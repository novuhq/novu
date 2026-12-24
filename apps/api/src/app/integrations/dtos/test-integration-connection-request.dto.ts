import { ApiPropertyOptional } from '@nestjs/swagger';
import { CredentialsDto } from '@novu/application-generic';
import { Type } from 'class-transformer';
import { IsOptional, ValidateNested } from 'class-validator';

export class TestIntegrationConnectionRequestDto {
  @ApiPropertyOptional({
    type: CredentialsDto,
    description:
      'Credentials to check in place of the saved ones, e.g. a replacement typed but not saved yet. Masked values keep the saved secret. Nothing is saved.',
  })
  @IsOptional()
  @Type(() => CredentialsDto)
  @ValidateNested()
  credentials?: CredentialsDto;
}

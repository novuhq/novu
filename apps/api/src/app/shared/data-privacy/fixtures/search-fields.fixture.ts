import { Controller, Get, Query } from '@nestjs/common';
import { arrayOf, SearchesCustomerData, SensitiveResource } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { FixtureProfileDto, FixtureProfileRedactor } from './profile.redactor.fixture';

class FixtureBaseSearchQueryDto {
  search?: string;
}

/** Query fields the search scan must flag, and fields it must let through. */
export class FixtureSearchQueryDto extends FixtureBaseSearchQueryDto {
  subscriberId?: string;

  @SearchesCustomerData(DataClassEnum.SUBSCRIBER_PROFILE)
  email?: string;

  phone?: string;

  name?: string;
}

/** Never mounted. */
@Controller('fixture-search')
export class FixtureSearchFieldsController {
  @Get()
  @SensitiveResource(arrayOf(FixtureProfileRedactor))
  list(@Query() _query: FixtureSearchQueryDto): FixtureProfileDto[] {
    return [];
  }

  @Get('by-email')
  listByEmail(@Query('email') _email: string, @Query('limit') _limit: number): string[] {
    return [];
  }

  @Get('count')
  count(@Query() _query: FixtureSearchQueryDto): { count: number } {
    return { count: 0 };
  }
}

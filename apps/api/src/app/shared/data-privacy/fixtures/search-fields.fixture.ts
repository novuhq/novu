import { Controller, Get, Query } from '@nestjs/common';
import { SearchesCustomerData } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';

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
  list(@Query() _query: FixtureSearchQueryDto): string[] {
    return [];
  }

  @Get('by-email')
  listByEmail(@Query('email') _email: string, @Query('limit') _limit: number): string[] {
    return [];
  }
}

import { Controller, Get } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { NoCustomerData } from '@novu/application-generic';
import { ApiRateLimitCategoryEnum, ApiRateLimitCostEnum } from '@novu/shared';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ExternalApiAccessible } from '../auth/framework/external-api.decorator';
import { ThrottlerCategory, ThrottlerCost } from '../rate-limiting/guards';

@Controller('/rate-limiting')
@RequireAuthentication()
@ApiExcludeController()
export class TestApiRateLimitController {
  @ExternalApiAccessible()
  @Get('/no-category-no-cost')
  @NoCustomerData('a fixed true value')
  noCategoryNoCost() {
    return true;
  }

  @ExternalApiAccessible()
  @ThrottlerCost(ApiRateLimitCostEnum.SINGLE)
  @Get('/no-category-single-cost')
  @NoCustomerData('a fixed true value')
  noCategorySingleCost() {
    return true;
  }

  @ExternalApiAccessible()
  @ThrottlerCategory(ApiRateLimitCategoryEnum.GLOBAL)
  @Get('/global-category-no-cost')
  @NoCustomerData('a fixed true value')
  globalCategoryNoCost() {
    return true;
  }

  @ExternalApiAccessible()
  @ThrottlerCategory(ApiRateLimitCategoryEnum.GLOBAL)
  @ThrottlerCost(ApiRateLimitCostEnum.SINGLE)
  @Get('/global-category-single-cost')
  @NoCustomerData('a fixed true value')
  globalCategorySingleCost() {
    return true;
  }

  @ExternalApiAccessible()
  @ThrottlerCategory(ApiRateLimitCategoryEnum.GLOBAL)
  @ThrottlerCost(ApiRateLimitCostEnum.BULK)
  @Get('/global-category-bulk-cost')
  @NoCustomerData('a fixed true value')
  global() {
    return true;
  }

  @ExternalApiAccessible()
  @ThrottlerCategory(ApiRateLimitCategoryEnum.TRIGGER)
  @Get('/trigger-category-no-cost')
  @NoCustomerData('a fixed true value')
  triggerCategoryNoCost() {
    return true;
  }

  @ExternalApiAccessible()
  @ThrottlerCategory(ApiRateLimitCategoryEnum.TRIGGER)
  @ThrottlerCost(ApiRateLimitCostEnum.SINGLE)
  @Get('/trigger-category-single-cost')
  @NoCustomerData('a fixed true value')
  triggerCategorySingleCost() {
    return true;
  }

  @ExternalApiAccessible()
  @ThrottlerCategory(ApiRateLimitCategoryEnum.TRIGGER)
  @ThrottlerCost(ApiRateLimitCostEnum.BULK)
  @Get('/trigger-category-bulk-cost')
  @NoCustomerData('a fixed true value')
  triggerCategoryBulkCost() {
    return true;
  }
}
@ApiExcludeController()
@Controller('/rate-limiting-trigger-bulk')
@RequireAuthentication()
@ThrottlerCategory(ApiRateLimitCategoryEnum.TRIGGER)
@ThrottlerCost(ApiRateLimitCostEnum.BULK)
export class TestApiRateLimitBulkController {
  @ExternalApiAccessible()
  @Get('/no-category-no-cost-override')
  @NoCustomerData('a fixed true value')
  noCategoryNoCostOverride() {
    return true;
  }

  @ExternalApiAccessible()
  @ThrottlerCost(ApiRateLimitCostEnum.SINGLE)
  @Get('/no-category-single-cost-override')
  @NoCustomerData('a fixed true value')
  noCategorySingleCostOverride() {
    return true;
  }

  @ExternalApiAccessible()
  @Get('/global-category-no-cost-override')
  @NoCustomerData('a fixed true value')
  @ThrottlerCategory(ApiRateLimitCategoryEnum.GLOBAL)
  globalCategoryNoCostOverride() {
    return true;
  }
}

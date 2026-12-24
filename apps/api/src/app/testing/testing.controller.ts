import { Controller, Get, NotFoundException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { NoCustomerData, ProductFeature, ResourceCategory } from '@novu/application-generic';
import { ProductFeatureKeyEnum, ResourceEnum } from '@novu/shared';
import { env } from '../../config/env';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ExternalApiAccessible } from '../auth/framework/external-api.decorator';

@Controller('/testing')
@RequireAuthentication()
@ApiExcludeController()
export class TestingController {
  @ExternalApiAccessible()
  @Get('/product-feature')
  @NoCustomerData('a random number')
  @ProductFeature(ProductFeatureKeyEnum.TRANSLATIONS)
  async productFeatureGet(): Promise<{ number: number }> {
    if (env.NODE_ENV !== 'test') throw new NotFoundException();

    return { number: Math.random() };
  }

  @ExternalApiAccessible()
  @Get('/resource-limiting-default')
  @NoCustomerData('a random number')
  async resourceLimitingDefaultGet(): Promise<{ number: number }> {
    if (env.NODE_ENV !== 'test') throw new NotFoundException();

    return { number: Math.random() };
  }

  @ExternalApiAccessible()
  @Get('/resource-limiting-events')
  @NoCustomerData('a random number')
  @ResourceCategory(ResourceEnum.EVENTS)
  async resourceLimitingEventsGet(): Promise<{ number: number }> {
    if (env.NODE_ENV !== 'test') throw new NotFoundException();

    return { number: Math.random() };
  }
}

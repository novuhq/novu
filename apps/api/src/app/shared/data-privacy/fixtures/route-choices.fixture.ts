import { Controller, Get, Post } from '@nestjs/common';
import { NoCustomerData, SensitiveResource } from '@novu/application-generic';
import { FixtureProfileDto, FixtureProfileRedactor } from './profile.redactor.fixture';

const SHARED_REASON = 'counts only';
const computeReason = (): string => 'computed';

/** Routes the label check must flag, and routes it must let through. Never mounted. */
@Controller('fixture-choices')
export class FixtureRouteChoicesController {
  @Get('unlabelled')
  unlabelled(): Promise<{ count: number }> {
    return Promise.resolve({ count: 0 });
  }

  @Get('both')
  @SensitiveResource(FixtureProfileRedactor)
  @NoCustomerData('a profile')
  both(): Promise<FixtureProfileDto> {
    return Promise.resolve(new FixtureProfileDto());
  }

  @Post('empty-reason')
  @NoCustomerData('  ')
  emptyReason(): Promise<{ count: number }> {
    return Promise.resolve({ count: 0 });
  }

  @Get('computed-reason')
  @NoCustomerData(computeReason())
  computedReason(): Promise<{ count: number }> {
    return Promise.resolve({ count: 0 });
  }

  @Get('shared-reason')
  @NoCustomerData(SHARED_REASON)
  sharedReason(): Promise<{ count: number }> {
    return Promise.resolve({ count: 0 });
  }

  @Get('labelled')
  @NoCustomerData('workflow counts')
  labelled(): Promise<{ count: number }> {
    return Promise.resolve({ count: 0 });
  }

  @Get('marked')
  @SensitiveResource(FixtureProfileRedactor)
  marked(): Promise<FixtureProfileDto> {
    return Promise.resolve(new FixtureProfileDto());
  }
}

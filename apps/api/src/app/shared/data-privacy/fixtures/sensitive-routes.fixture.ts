import { ClassSerializerInterceptor, Controller, Get, UseInterceptors } from '@nestjs/common';
import { arrayOf, SensitiveResource } from '@novu/application-generic';
import { FixtureProfileDto, FixtureProfileRedactor } from './profile.redactor.fixture';

/** Routes the route check must flag, and routes it must let through. Never mounted. */
@Controller('fixture-profiles')
export class FixtureSensitiveRoutesController {
  @Get('unmarked')
  unmarked(): Promise<FixtureProfileDto> {
    return Promise.resolve(new FixtureProfileDto());
  }

  @Get('unmarked-list')
  unmarkedList(): Promise<{ data: FixtureProfileDto[]; hasMore: boolean }> {
    return Promise.resolve({ data: [], hasMore: false });
  }

  @Get('unmarked-array')
  unmarkedArray(): FixtureProfileDto[] {
    return [];
  }

  @Get('unmarked-nested')
  unmarkedNested(): Promise<{ outer: { middle: { inner: FixtureProfileDto | null } } }> {
    return Promise.resolve({ outer: { middle: { inner: null } } });
  }

  @Get('interceptor-after-redaction')
  @UseInterceptors(ClassSerializerInterceptor)
  @SensitiveResource(FixtureProfileRedactor)
  interceptorAfterRedaction(): FixtureProfileDto {
    return new FixtureProfileDto();
  }

  @Get('marked')
  @SensitiveResource(FixtureProfileRedactor)
  marked(): Promise<FixtureProfileDto> {
    return Promise.resolve(new FixtureProfileDto());
  }

  @Get('marked-array')
  @SensitiveResource(arrayOf(FixtureProfileRedactor))
  @UseInterceptors(ClassSerializerInterceptor)
  markedArrayWithInterceptorBelow(): FixtureProfileDto[] {
    return [];
  }

  @Get('unrelated')
  unrelated(): Promise<{ identifier: string; count: number }> {
    return Promise.resolve({ identifier: 'x', count: 0 });
  }
}

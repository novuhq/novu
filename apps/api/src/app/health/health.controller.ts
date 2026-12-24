import { Controller, Get, NotFoundException } from '@nestjs/common';
import { Body, Post } from '@nestjs/common/decorators';
import { ApiExcludeController } from '@nestjs/swagger';
import { HealthCheck, HealthCheckResult, HealthCheckService, HealthIndicatorFunction } from '@nestjs/terminus';
import {
  CacheServiceHealthIndicator,
  DalServiceHealthIndicator,
  ExternalApiAccessible,
  isBullMqEnabled,
  NoCustomerData,
  SkipPermissionsCheck,
  WorkflowQueueServiceHealthIndicator,
} from '@novu/application-generic';
import { version } from '../../../package.json';
import { env } from '../../config/env';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ApiCommonResponses, ApiCreatedResponse } from '../shared/framework/response.decorator';
import { DocumentationIgnore, SdkMethodName } from '../shared/framework/swagger/sdk.decorators';
import {
  IdempotenceTestingResponse,
  IdempotencyBehaviorEnum,
  IdempotencyTestingDto,
} from '../testing/dtos/idempotency.dto';

@Controller('health-check')
@ApiExcludeController()
export class HealthController {
  constructor(
    private healthCheckService: HealthCheckService,
    private cacheHealthIndicator: CacheServiceHealthIndicator,
    private dalHealthIndicator: DalServiceHealthIndicator,
    private workflowQueueHealthIndicator: WorkflowQueueServiceHealthIndicator
  ) {}

  @Get()
  @NoCustomerData('service health statuses')
  @HealthCheck()
  healthCheck(): Promise<HealthCheckResult> {
    const checks: HealthIndicatorFunction[] = [
      async () => this.dalHealthIndicator.isHealthy(),
      async () => ({
        apiVersion: {
          version,
          status: 'up',
        },
      }),
    ];

    /*
     * This indicator only reports whether the BullMQ Redis (MemoryDB) client is
     * up. `QUEUE_BACKEND=sqs` never opens that client, so the check would fail
     * every load balancer probe.
     */
    if (isBullMqEnabled()) {
      checks.push(async () => this.workflowQueueHealthIndicator.isHealthy());
    }

    if (env.ELASTICACHE_CLUSTER_SERVICE_HOST) {
      checks.push(async () => this.cacheHealthIndicator.isHealthy());
    }

    return this.healthCheckService.check(checks);
  }

  @ExternalApiAccessible()
  @RequireAuthentication()
  @ApiCommonResponses()
  @ApiCreatedResponse({ type: IdempotenceTestingResponse })
  @DocumentationIgnore()
  @SdkMethodName('testIdempotency')
  @Post('/test-idempotency')
  @NoCustomerData('a random number')
  @SkipPermissionsCheck()
  async testIdempotency(@Body() body: IdempotencyTestingDto): Promise<IdempotenceTestingResponse> {
    if (env.NODE_ENV !== 'test') throw new NotFoundException();

    const randomNumber = Math.random();
    if (body.expectedBehavior === IdempotencyBehaviorEnum.IMMEDIATE_RESPONSE) {
      return { number: randomNumber };
    }
    if (body.expectedBehavior === IdempotencyBehaviorEnum.IMMEDIATE_EXCEPTION) {
      throw new Error(new Date().toDateString());
    }
    if (body.expectedBehavior === IdempotencyBehaviorEnum.DELAYED_RESPONSE) {
      // for testing conflict
      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });
    }

    return { number: randomNumber };
  }
  @DocumentationIgnore()
  @ExternalApiAccessible()
  @RequireAuthentication()
  @ApiCommonResponses()
  @ApiCreatedResponse({ type: IdempotenceTestingResponse })
  @SdkMethodName('generateRandomNumber')
  @Get('/test-idempotency')
  @NoCustomerData('a random number')
  @SkipPermissionsCheck()
  async generateRandomNumber(): Promise<IdempotenceTestingResponse> {
    if (env.NODE_ENV !== 'test') throw new NotFoundException();

    const randomNumber = Math.random();

    return { number: randomNumber };
  }
}

import {
  applyDecorators,
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PinoLogger, RequestLogRepository } from '@novu/application-generic';
import { UserSessionData } from '@novu/shared';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { TriggerEventResponseDto } from '../../events/dtos/trigger-event-response.dto';
import { RequestLogSensitiveFields } from '../services/request-log-sensitive-fields.service';
import { buildLog, RequestLogRow } from '../utils/mappers';

const LOG_ANALYTICS_KEY = 'logAnalytics';

export enum AnalyticsStrategyEnum {
  BASIC = 'basic',
  EVENTS = 'events',
  EVENTS_BULK = 'events_bulk',
}

export function LogAnalytics(strategy: AnalyticsStrategyEnum = AnalyticsStrategyEnum.BASIC): MethodDecorator {
  return applyDecorators(SetMetadata(LOG_ANALYTICS_KEY, strategy));
}

/** The strategy of a route decorated with @LogAnalytics (the triggers); undefined for any other route. */
export function getAnalyticsStrategy(
  reflector: Reflector,
  context: ExecutionContext
): AnalyticsStrategyEnum | undefined {
  return reflector.get<AnalyticsStrategyEnum | undefined>(LOG_ANALYTICS_KEY, context.getHandler());
}

@Injectable()
export class AnalyticsLogsInterceptor implements NestInterceptor {
  constructor(
    private readonly requestLogRepository: RequestLogRepository,
    private readonly logger: PinoLogger,
    private readonly reflector: Reflector,
    private readonly requestLogSensitiveFields: RequestLogSensitiveFields
  ) {
    this.logger.setContext(this.constructor.name);
  }

  private shouldLogAnalytics(context: ExecutionContext): boolean {
    const strategy = getAnalyticsStrategy(this.reflector, context);

    this.logger.debug(`Analytics logs should log strategy: ${strategy}`);

    return strategy !== undefined;
  }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const shouldRun = await this.shouldRun(context);

    this.logger.debug(`Analytics logs should run LOG_ANALYTICS_KEY: ${shouldRun}`);

    if (!shouldRun) {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest();
    const user = req.user as UserSessionData;
    const start = Date.now();
    const res = context.switchToHttp().getResponse();

    this.logger.debug('Analytics logs interceptor started');

    return next.handle().pipe(
      tap(async (data) => {
        const duration = Date.now() - start;

        try {
          // Read beside the response without holding it, like the write. A failed read rejects: no row, never unfiltered.
          const matcher = await this.requestLogSensitiveFields.forSession(user);
          const basicLog = buildLog(req, res.statusCode, data, user, duration, matcher);
          if (!basicLog) {
            this.logger.warn('Analytics log construction failed - unable to track request metrics');

            return;
          }

          const analyticsLog = this.buildLogByStrategy(context, basicLog, data);

          this.logger.debug({ analyticsLog }, 'Analytics log Inserting');
          await this.requestLogRepository.create(analyticsLog, {
            organizationId: user?.organizationId,
            environmentId: user?.environmentId,
            userId: user?._id,
          });
          this.logger.debug('Analytics log Inserted');
        } catch (err) {
          this.logger.error({ err }, 'Failed to log analytics to ClickHouse after retries');
        }
      })
    );
  }

  private async shouldRun(context: ExecutionContext): Promise<boolean> {
    const shouldLog = this.shouldLogAnalytics(context);

    if (!shouldLog) return false;

    const isEnabled = process.env.IS_ANALYTICS_LOGS_ENABLED === 'true';

    this.logger.debug(
      `Analytics logs should run IS_ANALYTICS_LOGS_ENABLED: ${process.env.IS_ANALYTICS_LOGS_ENABLED}, isEnabled: ${isEnabled}`
    );

    if (!isEnabled) return false;

    return true;
  }

  private buildLogByStrategy(context: ExecutionContext, analyticsLog: RequestLogRow, res: unknown): RequestLogRow {
    const strategy = getAnalyticsStrategy(this.reflector, context);

    if (strategy === AnalyticsStrategyEnum.EVENTS) {
      const eventResponse = (res as { data?: TriggerEventResponseDto }).data;

      if (eventResponse?.transactionId) {
        return {
          ...analyticsLog,
          transaction_id: eventResponse.transactionId,
        };
      }
    }

    if (strategy === AnalyticsStrategyEnum.EVENTS_BULK) {
      const bulkEventResponse = (res as { data?: TriggerEventResponseDto[] }).data;

      if (Array.isArray(bulkEventResponse)) {
        const transactionIds = bulkEventResponse
          .map((response) => response.transactionId)
          .filter(Boolean)
          .join(',');

        if (transactionIds) {
          return {
            ...analyticsLog,
            transaction_id: transactionIds,
          };
        }
      }
    }

    return analyticsLog;
  }
}

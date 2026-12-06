import {
  applyDecorators,
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FeatureFlagsService, PinoLogger, RequestLogRepository } from '@novu/application-generic';
import { ApiAuthSchemeEnum, FeatureFlagsKeysEnum, UserSessionData } from '@novu/shared';
import { Response } from 'express';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { TriggerEventResponseDto } from '../../events/dtos/trigger-event-response.dto';
import { RequestWithReqId } from '../middleware/request-id.middleware';
import { buildApiKeyRequestLog, buildLog, RequestLogRow } from '../utils/mappers';

const LOG_ANALYTICS_KEY = 'logAnalytics';

export enum AnalyticsStrategyEnum {
  BASIC = 'basic',
  EVENTS = 'events',
  EVENTS_BULK = 'events_bulk',
}

export function LogAnalytics(strategy: AnalyticsStrategyEnum = AnalyticsStrategyEnum.BASIC): MethodDecorator {
  return applyDecorators(SetMetadata(LOG_ANALYTICS_KEY, strategy));
}

/** What AnalyticsLogsGuard, AnalyticsLogsInterceptor and AllExceptionsFilter leave on a request for each other. */
export type AnalyticsLogsRequest = RequestWithReqId & {
  user?: UserSessionData;
  /** Set by the guard on a route decorated with @LogAnalytics. */
  _shouldLogAnalytics?: boolean;
  /** When the guard saw the request. An API key request's row measures its duration from here. */
  _requestLogStartedAt?: number;
  /** The organization's IS_API_KEY_REQUEST_LOGS_ENABLED, kept once read so the exception filter doesn't read it again. */
  _isApiKeyRequestLogEnabled?: boolean;
  /** Set once a row is written, so an error raised after the handler returned doesn't get a second one. */
  _isRequestLogged?: boolean;
};

/**
 * Whether the request was made with a secret API key by an organization that logs every such request. Dashboard
 * sessions, Inbox subscribers and keyless calls are never logged this way; the flag is read only for an API key.
 */
export async function shouldLogApiKeyRequest(
  req: AnalyticsLogsRequest,
  featureFlagsService: FeatureFlagsService
): Promise<boolean> {
  const { user } = req;

  if (user?.scheme !== ApiAuthSchemeEnum.API_KEY) return false;

  if (req._isApiKeyRequestLogEnabled === undefined) {
    try {
      req._isApiKeyRequestLogEnabled = await featureFlagsService.getFlag({
        key: FeatureFlagsKeysEnum.IS_API_KEY_REQUEST_LOGS_ENABLED,
        defaultValue: false,
        organization: { _id: user.organizationId },
        environment: { _id: user.environmentId },
      });
    } catch {
      // Unlogged rather than failed: a rejection here would fail the request, or crash the process from the filter.
      req._isApiKeyRequestLogEnabled = false;
    }
  }

  return req._isApiKeyRequestLogEnabled;
}

export function getRequestLogDuration(req: AnalyticsLogsRequest): number {
  return req._requestLogStartedAt === undefined ? 0 : Date.now() - req._requestLogStartedAt;
}

@Injectable()
export class AnalyticsLogsInterceptor implements NestInterceptor {
  constructor(
    private readonly requestLogRepository: RequestLogRepository,
    private readonly logger: PinoLogger,
    private readonly reflector: Reflector,
    private readonly featureFlagsService: FeatureFlagsService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  private shouldLogAnalytics(context: ExecutionContext): boolean {
    const strategy = this.getAnalyticsStrategy(context);

    this.logger.debug(`Analytics logs should log strategy: ${strategy}`);

    return strategy !== undefined;
  }

  private getAnalyticsStrategy(context: ExecutionContext): AnalyticsStrategyEnum | undefined {
    return this.reflector.get<AnalyticsStrategyEnum | undefined>(LOG_ANALYTICS_KEY, context.getHandler());
  }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const isEnabled = process.env.IS_ANALYTICS_LOGS_ENABLED === 'true';

    this.logger.debug(`Analytics logs should run IS_ANALYTICS_LOGS_ENABLED: ${process.env.IS_ANALYTICS_LOGS_ENABLED}`);

    if (!isEnabled) {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest<AnalyticsLogsRequest>();
    const res = context.switchToHttp().getResponse<Response>();

    if (this.shouldLogAnalytics(context)) {
      return this.logAnalytics(context, next, req, res);
    }

    if (await shouldLogApiKeyRequest(req, this.featureFlagsService)) {
      return next
        .handle()
        .pipe(
          tap(() =>
            this.createLog(
              req,
              buildApiKeyRequestLog(req, res.statusCode, req.user ?? null, getRequestLogDuration(req))
            )
          )
        );
    }

    return next.handle();
  }

  private logAnalytics(
    context: ExecutionContext,
    next: CallHandler,
    req: AnalyticsLogsRequest,
    res: Response
  ): Observable<unknown> {
    const user = req.user as UserSessionData;
    const start = Date.now();

    this.logger.debug('Analytics logs interceptor started');

    return next.handle().pipe(
      tap(async (data) => {
        const duration = Date.now() - start;
        const basicLog = buildLog(req, res.statusCode, data, user, duration);
        if (!basicLog) {
          this.logger.warn('Analytics log construction failed - unable to track request metrics');

          return;
        }

        await this.createLog(req, this.buildLogByStrategy(context, basicLog, data));
      })
    );
  }

  private async createLog(req: AnalyticsLogsRequest, log: RequestLogRow | null): Promise<void> {
    if (!log) return;

    req._isRequestLogged = true;

    try {
      this.logger.debug({ analyticsLog: log }, 'Analytics log Inserting');
      await this.requestLogRepository.create(log, {
        organizationId: req.user?.organizationId,
        environmentId: req.user?.environmentId,
        userId: req.user?._id,
      });
      this.logger.debug('Analytics log Inserted');
    } catch (err) {
      this.logger.error({ err }, 'Failed to log analytics to ClickHouse after retries');
    }
  }

  private buildLogByStrategy(context: ExecutionContext, analyticsLog: RequestLogRow, res: unknown): RequestLogRow {
    const strategy = this.getAnalyticsStrategy(context);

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

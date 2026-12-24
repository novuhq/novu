import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FeatureFlagsService, PinoLogger, RequestLogRepository } from '@novu/application-generic';
import { ApiAuthSchemeEnum, FeatureFlagsKeysEnum, UserSessionData } from '@novu/shared';
import { Response } from 'express';
import { env } from '../../../config/env';
import type { ErrorDto } from '../../../error-dto';
import { RequestWithReqId } from '../middleware/request-id.middleware';
import { RequestLogSensitiveFields } from '../services/request-log-sensitive-fields.service';
import { buildApiKeyRequestLog } from '../utils/mappers';
import { getAnalyticsStrategy } from './analytics-logs.interceptor';

// What a row says when the caller hung up before the response went out: its status code isn't what they saw.
const CLIENT_CLOSED_REQUEST = 499;

/** What AnalyticsLogsGuard and AllExceptionsFilter leave on a request for its row. */
export type AnalyticsLogsRequest = RequestWithReqId & {
  user?: UserSessionData;
  /** Set by the guard on a route decorated with @LogAnalytics. */
  _shouldLogAnalytics?: boolean;
  /** The error the exception filter answered with, for the row of a request made with a secret API key. */
  _requestLogErrorDto?: ErrorDto;
};

/**
 * Analytics Logs Guard
 *
 * This guard sets the `_shouldLogAnalytics` flag on incoming requests early in the NestJS lifecycle.
 * It runs BEFORE interceptors, ensuring the flag is available even if interceptors throw exceptions.
 *
 * Why use a Guard instead of an Interceptor?
 * - Guards execute before interceptors in the NestJS request lifecycle
 * - If any interceptor throws an exception, subsequent interceptors never run, so the flag
 *   cannot be reliably set by an interceptor that might not execute
 * - By setting the flag in a guard, AllExceptionsFilter can always check for analytics logging
 *   regardless of which interceptor threw the exception
 * - AllExceptionsFilter cannot access decorator metadata directly since it operates outside
 *   the normal request lifecycle and doesn't have access to the original ExecutionContext
 *
 * Example execution order:
 * 1. Guard runs → sets _shouldLogAnalytics = true
 * 2. QuotaThrottlerInterceptor runs → throws exception
 * 3. AllExceptionsFilter runs → finds _shouldLogAnalytics = true → logs analytics
 *
 * Every other request gets its row, if it was made with a secret API key, when its response closes: by then the
 * session and the final status are known, whichever guard, interceptor or filter answered it. That covers an
 * idempotent replay, which never reaches AnalyticsLogsInterceptor (a replayed trigger still gets no row), and an
 * error raised after the handler returned.
 */
@Injectable()
export class AnalyticsLogsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly requestLogRepository: RequestLogRepository,
    private readonly featureFlagsService: FeatureFlagsService,
    private readonly logger: PinoLogger,
    private readonly requestLogSensitiveFields: RequestLogSensitiveFields
  ) {
    this.logger.setContext(this.constructor.name);
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AnalyticsLogsRequest>();

    if (getAnalyticsStrategy(this.reflector, context) !== undefined) {
      request._shouldLogAnalytics = true;
    } else if (env.IS_ANALYTICS_LOGS_ENABLED) {
      const response = context.switchToHttp().getResponse<Response>();
      const startedAt = Date.now();

      response.once('close', () => {
        // Caught here: a rejection escaping this listener would take the process down
        this.logApiKeyRequest(request, response, { startedAt, duration: Date.now() - startedAt }).catch((err) => {
          this.logger.warn({ err }, 'Failed to log the API key request to ClickHouse');
        });
      });
    }

    // Always return true - this guard never blocks requests, it only sets metadata
    return true;
  }

  /**
   * Dashboard sessions, Inbox subscribers, keyless calls and keys that never resolved to an environment have no
   * API key session, so the flag is read only for a request that has one.
   */
  private async logApiKeyRequest(
    req: AnalyticsLogsRequest,
    res: Response,
    timing: { startedAt: number; duration: number }
  ): Promise<void> {
    const { user } = req;

    if (user?.scheme !== ApiAuthSchemeEnum.API_KEY) return;

    const isEnabled = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_API_KEY_REQUEST_LOGS_ENABLED,
      defaultValue: false,
      organization: { _id: user.organizationId },
      environment: { _id: user.environmentId },
    });

    if (!isEnabled) return;

    // A failed read rejects, so no row is stored unfiltered.
    const matcher = await this.requestLogSensitiveFields.forSession(user);
    const statusCode = res.writableEnded ? res.statusCode : CLIENT_CLOSED_REQUEST;
    const log = buildApiKeyRequestLog(req, statusCode, user, timing, req._requestLogErrorDto, matcher);

    if (!log) return;

    await this.requestLogRepository.create(log, {
      organizationId: user.organizationId,
      environmentId: user.environmentId,
      userId: user._id,
    });
  }
}

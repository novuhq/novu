import { randomUUID } from 'node:crypto';
import { ArgumentsHost, ExceptionFilter, HttpException, HttpStatus, PayloadTooLargeException } from '@nestjs/common';
import { InternalServerErrorException } from '@nestjs/common/exceptions/internal-server-error.exception';
import { HttpArgumentsHost } from '@nestjs/common/interfaces';
import {
  CommandValidationException,
  maskRequestUrl,
  PinoLogger,
  RequestLogRepository,
} from '@novu/application-generic';
import { UserSessionData } from '@novu/shared';
import { captureException } from '@sentry/node';
import { Response } from 'express';
import { ZodError } from 'zod';
import { AnalyticsLogsRequest } from './app/shared/framework/analytics-logs.guard';
import { RequestWithReqId } from './app/shared/middleware/request-id.middleware';
import { RequestLogSensitiveFields } from './app/shared/services/request-log-sensitive-fields.service';
import { buildErrorLog } from './app/shared/utils/mappers';
import { env } from './config/env';
import { ErrorDto, ValidationErrorDto } from './error-dto';

const ERROR_MSG_500 = `Internal server error, contact support and provide them with the errorId`;

class ValidationPipeError {
  response: { message: string[] | string };
}

interface HttpErrorLike extends Error {
  status: number;
  expose: boolean;
}

interface MulterErrorLike extends Error {
  code: string;
  field?: string;
}

export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    private readonly logger: PinoLogger,
    private readonly requestLogRepository: RequestLogRepository,
    private readonly requestLogSensitiveFields: RequestLogSensitiveFields
  ) {}
  async catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<AnalyticsLogsRequest>();
    const errorDto = this.buildErrorResponse(exception, request);

    // TODO: In same cases the statusCode is a string. We should investigate why this is happening.
    const statusCode = Number(errorDto.statusCode);
    if (statusCode >= 500) {
      this.logError(errorDto, exception);
    }

    // This is for backwards compatibility for clients waiting for the context elements to appear flat
    const finalResponse = { ...errorDto.ctx, ...errorDto };

    await this.createAnalyticsLog(ctx, request, statusCode, errorDto);

    /*
     * A response that has already started cannot be replaced. Writing to it again throws
     * from this async method, which surfaces as an unhandled rejection and takes the
     * whole process down (see the `unhandledRejection` handler in bootstrap.ts).
     */
    if (response.headersSent) {
      this.logger.warn(
        { err: exception, error: { ...errorDto, path: maskRequestUrl(errorDto.path) } },
        `Exception raised after the response was sent, skipping the error response: statusCode=${statusCode}`
      );

      return;
    }

    // For the row AnalyticsLogsGuard writes when the response closes, if the request was made with a secret API key
    request._requestLogErrorDto = errorDto;
    response.status(statusCode).json(finalResponse);
  }

  private async createAnalyticsLog(
    ctx: HttpArgumentsHost,
    request: RequestWithReqId,
    statusCode: number,
    errorDto: ErrorDto
  ) {
    const shouldRun = await this.shouldRun(ctx);

    if (!shouldRun) return;

    const req = ctx.getRequest();
    const user = req.user as UserSessionData;

    /**
     * Fire-and-forget reading the organization's sensitive fields and the
     * ClickHouse write, so neither blocks the error response. A failed read
     * writes no row rather than an unfiltered one. The `.catch` handler is
     * required to prevent unhandled promise rejections from escaping to
     * the runtime when the read or the underlying ClickHouse write rejects.
     */
    this.requestLogSensitiveFields
      .forSession(user)
      .then(async (matcher) => {
        const basicLog = buildErrorLog(request, statusCode, errorDto, user, matcher);

        if (!basicLog) return;

        await this.requestLogRepository.create(basicLog, {
          organizationId: user?.organizationId,
          environmentId: user?.environmentId,
          userId: user?._id,
        });
      })
      .catch((err) => {
        this.logger.warn({ err }, 'Failed to log analytics to ClickHouse after retries');
      });
  }

  private async shouldRun(ctx: HttpArgumentsHost): Promise<boolean> {
    const req = ctx.getRequest();

    // Check if the analytics metadata was set by the guard (AnalyticsLogsGuard)
    if (req._shouldLogAnalytics !== true) return false;

    const isEnabled = env.IS_ANALYTICS_LOGS_ENABLED;

    return isEnabled;
  }

  private logError(errorDto: ErrorDto, exception: unknown) {
    const path = maskRequestUrl(errorDto.path);

    this.logger.error(
      {
        /**
         * It's important to use `err` as the key, pino (the logger we use) will
         * log an empty object if the key is not `err`
         *
         * @see https://github.com/pinojs/pino/issues/819#issuecomment-611995074
         */
        err: exception,
        error: { ...errorDto, path },
      },
      /*
       * The errorId and path go into the message text so a plain-text search for the
       * errorId a customer reports finds this log — nested attributes like
       * `error.errorId` are not reliably indexed for full-text search. The query string
       * is stripped from the path because it may contain single-use secrets
       * (OAuth codes, invite tokens) or a subscriber's details.
       */
      `Unhandled exception: statusCode=${errorDto.statusCode} path=${path}${errorDto.errorId ? ` errorId=${errorDto.errorId}` : ''}`
    );
  }

  private buildErrorDto(request: RequestWithReqId, statusCode: number, message: string, ctx?: object): ErrorDto {
    return {
      statusCode,
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
      ctx,
    };
  }

  private buildErrorResponse(exception: unknown, request: RequestWithReqId): ErrorDto {
    if (exception instanceof HttpException && exception.name === 'ThrottlerException') {
      return this.handlerThrottlerException(request);
    }

    if (exception instanceof ZodError) {
      return this.handleZod(exception, request);
    }
    if (exception instanceof CommandValidationException) {
      return this.handleCommandValidation(exception, request);
    }
    if (this.isBadRequestWithMultipleExceptions(exception)) {
      return this.handleValidationPipeValidation(exception, request);
    }

    if (exception instanceof HttpException && !(exception instanceof InternalServerErrorException)) {
      return this.handleOtherHttpExceptions(exception, request);
    }

    if (this.isPayloadTooLargeError(exception)) {
      return this.handleOtherHttpExceptions(new PayloadTooLargeException(), request);
    }

    if (this.isMulterError(exception)) {
      return this.handleMulterError(exception, request);
    }

    if (this.isExposedClientHttpError(exception)) {
      return this.buildErrorDto(request, exception.status, exception.message);
    }

    return this.buildA5xxError(request, exception);
  }

  /**
   * Errors created with `http-errors`, as thrown by body-parser/raw-body before a request
   * reaches a controller: `request.aborted` when the client disconnects mid-body,
   * `entity.parse.failed` for malformed JSON, unsupported charset/encoding, and so on.
   * They aren't Nest HttpExceptions, so without this they would be reported as 500s.
   * `expose` is set by http-errors only for 4xx errors whose message is safe to return.
   */
  private isExposedClientHttpError(exception: unknown): exception is HttpErrorLike {
    if (!(exception instanceof Error)) return false;
    const { status, expose } = exception as Partial<HttpErrorLike>;

    return expose === true && typeof status === 'number' && status >= 400 && status < 500;
  }

  private isPayloadTooLargeError(exception: unknown) {
    return exception?.constructor?.name === 'PayloadTooLargeError';
  }

  /**
   * @nestjs/platform-express maps multer errors to HTTP errors by message text, so any
   * message it doesn't know (multer 2.4 renamed LIMIT_UNEXPECTED_FILE, and added new codes)
   * reaches this filter as a raw MulterError. These are always caused by the client's upload.
   */
  private isMulterError(exception: unknown): exception is MulterErrorLike {
    return (
      exception instanceof Error &&
      exception.name === 'MulterError' &&
      typeof (exception as MulterErrorLike).code === 'string'
    );
  }

  private handleMulterError(exception: MulterErrorLike, request: RequestWithReqId): ErrorDto {
    if (exception.code === 'LIMIT_FILE_SIZE') {
      return this.handleOtherHttpExceptions(new PayloadTooLargeException(exception.message), request);
    }

    const message = exception.field ? `${exception.message} - ${exception.field}` : exception.message;

    return this.buildErrorDto(request, HttpStatus.BAD_REQUEST, message);
  }

  private isBadRequestWithMultipleExceptions(exception: unknown): exception is ValidationPipeError {
    // noinspection UnnecessaryLocalVariableJS
    const isBadRequestExceptionFromValidationPipe =
      exception instanceof Object &&
      safeHasProperty(exception, 'response') &&
      safeHasProperty((exception as { response: unknown }).response, 'message') &&
      Array.isArray((exception as { response: { message: unknown } }).response.message);

    return isBadRequestExceptionFromValidationPipe;
  }
  private buildA5xxError(request: RequestWithReqId, exception: unknown) {
    const errorDto500 = this.buildErrorDto(request, HttpStatus.INTERNAL_SERVER_ERROR, ERROR_MSG_500);

    return {
      ...errorDto500,
      errorId: this.getUuid(exception),
    };
  }

  private handleOtherHttpExceptions(exception: HttpException, request: RequestWithReqId): ErrorDto {
    const status = exception.getStatus();
    const response = exception.getResponse();
    const { innerMsg, tempContext } = this.buildMsgAndContextForHttpError(response, status);

    return this.buildErrorDto(request, status || 500, innerMsg, tempContext);
  }

  private buildMsgAndContextForHttpError(response: string | object | { message: string }, status: number) {
    if (typeof response === 'string') {
      return { innerMsg: response as string };
    }

    if (safeHasProperty(response, 'message')) {
      const { message, ...ctx } = response as { message: string };

      return { innerMsg: message, tempContext: ctx };
    }
    if (typeof response === 'object' && response !== null) {
      return { innerMsg: `Api Exception Raised with status ${status}`, tempContext: response };
    }

    return { innerMsg: `Api Exception Raised with status ${status}` };
  }

  private handleCommandValidation(
    exception: CommandValidationException,
    request: RequestWithReqId
  ): ValidationErrorDto {
    const errorDto = this.buildErrorDto(request, HttpStatus.UNPROCESSABLE_ENTITY, exception.message, {});

    return { ...errorDto, errors: exception.constraintsViolated };
  }

  private getUuid(exception: unknown) {
    if (env.SENTRY_DSN) {
      try {
        return captureException(exception);
      } catch (e) {
        return randomUUID();
      }
    } else {
      return randomUUID();
    }
  }
  private handleZod(exception: ZodError, request: RequestWithReqId): ErrorDto {
    const ctx = {
      errors: exception.issues.map((err) => ({
        message: err.message,
        path: err.path,
      })),
    };

    return this.buildErrorDto(request, HttpStatus.BAD_REQUEST, 'Zod Validation Failed', ctx);
  }

  private handleValidationPipeValidation(exception: ValidationPipeError, request: RequestWithReqId) {
    const errorDto = this.buildErrorDto(request, HttpStatus.UNPROCESSABLE_ENTITY, 'Validation Error', {});

    return { ...errorDto, errors: { general: { messages: exception.response.message, value: 'No Value Recorded' } } };
  }

  private handlerThrottlerException(request: RequestWithReqId) {
    return this.buildErrorDto(request, HttpStatus.TOO_MANY_REQUESTS, 'API rate limit exceeded', {});
  }
}

function safeHasProperty(obj: unknown, property: string): boolean {
  return typeof obj === 'object' && obj !== null && property in obj;
}

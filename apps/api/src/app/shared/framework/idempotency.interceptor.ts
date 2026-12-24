import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NestInterceptor,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  CacheService,
  FeatureFlagsService,
  HttpResponseHeaderKeysEnum,
  Instrument,
  PinoLogger,
} from '@novu/application-generic';
import { ApiAuthSchemeEnum, FeatureFlagsKeysEnum, UserSessionData } from '@novu/shared';
import { createHash } from 'crypto';
import { Observable, of, throwError } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { env } from '../../../config/env';
import { isInternalAuthScheme } from '../utils/auth.utils';
import { EXCLUDE_FROM_IDEMPOTENCY } from './exclude-from-idempotency';
import { restoreCachedHttpException, serializeCachedHttpError } from './idempotency-http-error';

const IDEMPOTENCY_CACHE_TTL = 60 * 60 * 24; // 24h
const IDEMPOTENCY_PROGRESS_TTL = 60 * 5; // 5min

enum ReqStatusEnum {
  PROGRESS = 'in-progress',
  SUCCESS = 'success',
  ERROR = 'error',
}

const DOCS_LINK = 'https://docs.novu.co/additional-resources/idempotency';
const ALLOWED_METHODS = ['post', 'patch'];
/** Callers that are the organization's own client rather than one of its members, so they share one cache scope. */
const ORGANIZATION_CLIENT_SCHEMES = new Set<string>([ApiAuthSchemeEnum.API_KEY, ApiAuthSchemeEnum.KEYLESS]);

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly cacheService: CacheService,
    private featureFlagService: FeatureFlagsService,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  protected async isEnabled(context: ExecutionContext): Promise<boolean> {
    const isExcluded = this.reflector.getAllAndOverride<boolean>(EXCLUDE_FROM_IDEMPOTENCY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isExcluded) {
      return false;
    }

    const isAllowedAuthScheme = this.isAllowedAuthScheme(context);
    if (!isAllowedAuthScheme) {
      return true;
    }

    const user = this.getReqUser(context);
    const { organizationId, environmentId, _id } = user;

    return await this.featureFlagService.getFlag({
      key: FeatureFlagsKeysEnum.IS_API_IDEMPOTENCY_ENABLED,
      defaultValue: false,
      environment: { _id: environmentId },
      organization: { _id: organizationId },
      user: { _id },
    });
  }

  @Instrument()
  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest();
    const isAllowedMethod = ALLOWED_METHODS.includes(request.method.toLowerCase());
    const idempotencyKey = this.getIdempotencyKey(context);
    const isEnabled = await this.isEnabled(context);
    if (!idempotencyKey || !isAllowedMethod || !isEnabled) {
      return next.handle();
    }

    if (idempotencyKey?.length > 255) {
      return throwError(
        () =>
          new BadRequestException(
            `idempotencyKey "${idempotencyKey}" has exceeded the maximum allowed length of 255 characters`
          )
      );
    }
    const cacheKey = this.getCacheKey(context);

    try {
      const bodyHash = this.hashRequestBody(request.body);
      // if 1st time we are seeing the request, marks the request as in-progress if not, does nothing
      const isNewReq = await this.setCache(
        cacheKey,
        { status: ReqStatusEnum.PROGRESS, bodyHash },
        IDEMPOTENCY_PROGRESS_TTL,
        true
      );
      // Check if the idempotency key is in the cache
      if (isNewReq) {
        return await this.handleNewRequest(context, next, bodyHash);
      } else {
        return await this.handlerDuplicateRequest(context, bodyHash);
      }
    } catch (err) {
      if (err instanceof HttpException) {
        return throwError(() => err);
      }

      this.logger.warn(
        { err, idempotencyKey },
        `An error occurred while making idempotency check, key:${idempotencyKey}`
      );

      return throwError(() => new ServiceUnavailableException());
    }
  }

  private getIdempotencyKey(context: ExecutionContext): string | undefined {
    const request = context.switchToHttp().getRequest();

    return request.headers[HttpResponseHeaderKeysEnum.IDEMPOTENCY_KEY.toLocaleLowerCase()];
  }

  private getReqUser(context: ExecutionContext): UserSessionData {
    const req = context.switchToHttp().getRequest();

    return req.user;
  }

  private isAllowedAuthScheme(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const { authScheme } = req;

    // `Internal` callers retry with the same idempotency key, so their retries must be deduplicated too.
    return authScheme === ApiAuthSchemeEnum.API_KEY || isInternalAuthScheme(authScheme);
  }

  private getCacheKey(context: ExecutionContext): string {
    const user = this.getReqUser(context);
    if (user === undefined) {
      const message = 'Cannot build idempotency cache key without user';
      this.logger.error(message);
      throw new InternalServerErrorException(message);
    }
    /*
     * An API key is the organization's own client, but dashboard sessions, OAuth and Internal tokens act for
     * different members of the same organization, so one member's key must never replay another member's
     * response: Hide may mask what one member sees and not another.
     */
    // The `:internal:` tag keeps an API key caller from forging a member's key by prefixing a user id.
    const scope = ORGANIZATION_CLIENT_SCHEMES.has(user.scheme)
      ? user.organizationId
      : `${user.organizationId}:internal:${user._id}`;

    return `${env.NODE_ENV}-${scope}-${this.getIdempotencyKey(context)}`;
  }

  async setCache(
    key: string,
    val: { status: ReqStatusEnum; bodyHash: string; data?: unknown; statusCode?: number },
    ttl: number,
    ifNotExists?: boolean
  ): Promise<string | null> {
    try {
      if (ifNotExists) {
        return await this.cacheService.setIfNotExist(key, JSON.stringify(val), { ttl });
      }
      await this.cacheService.set(key, JSON.stringify(val), { ttl });
    } catch (err) {
      this.logger.warn({ err, key }, `An error occurred while setting idempotency cache, key:${key}`);
    }

    return null;
  }

  private setHeaders(response: { set(key: string, value: string): unknown }, headers: Record<string, string>) {
    Object.keys(headers).forEach((key) => {
      if (headers[key]) {
        response.set(key, headers[key]);
      }
    });
  }

  private hashRequestBody(body: object): string {
    const hash = createHash('blake2s256');

    try {
      hash.update(Buffer.from(JSON.stringify(body)));
    } catch (error) {
      // For multipart/form-data or other non-serializable bodies,
      // create a hash from the object's string representation
      hash.update(Buffer.from(String(body)));
    }

    return hash.digest('hex');
  }

  private async handlerDuplicateRequest(context: ExecutionContext, bodyHash: string): Promise<Observable<unknown>> {
    const cacheKey = this.getCacheKey(context);
    const idempotencyKey = this.getIdempotencyKey(context) ?? '';
    const data = await this.cacheService.get(cacheKey);
    this.setHeaders(context.switchToHttp().getResponse(), {
      [HttpResponseHeaderKeysEnum.IDEMPOTENCY_KEY]: idempotencyKey,
    });
    if (!data) {
      this.logger.warn({ idempotencyKey }, `Idempotency cache entry is missing, key:${idempotencyKey}`);
      this.setHeaders(context.switchToHttp().getResponse(), {
        [HttpResponseHeaderKeysEnum.RETRY_AFTER]: `1`,
        [HttpResponseHeaderKeysEnum.LINK]: DOCS_LINK,
      });

      throw new ConflictException(
        `Request with key "${idempotencyKey}" is currently being processed. Please retry after 1 second`
      );
    }

    const parsed = JSON.parse(data);
    if (parsed.status === ReqStatusEnum.PROGRESS) {
      // api call is in progress, so client need to handle this case
      this.logger.trace(`previous api call in progress rejecting the request. key: "${idempotencyKey}"`);
      this.setHeaders(context.switchToHttp().getResponse(), {
        [HttpResponseHeaderKeysEnum.RETRY_AFTER]: `1`,
        [HttpResponseHeaderKeysEnum.LINK]: DOCS_LINK,
      });

      throw new ConflictException(
        `Request with key "${idempotencyKey}" is currently being processed. Please retry after 1 second`
      );
    }
    if (bodyHash !== parsed.bodyHash) {
      // different body sent than before
      this.logger.trace(`idempotency key is being reused for different bodies. key: "${idempotencyKey}"`);
      this.setHeaders(context.switchToHttp().getResponse(), {
        [HttpResponseHeaderKeysEnum.LINK]: DOCS_LINK,
      });

      throw new UnprocessableEntityException(
        `Request with key "${idempotencyKey}" is being reused for a different body`
      );
    }
    this.setHeaders(context.switchToHttp().getResponse(), { [HttpResponseHeaderKeysEnum.IDEMPOTENCY_REPLAY]: 'true' });

    // already seen the request return cached response
    if (parsed.status === ReqStatusEnum.ERROR) {
      const restored = restoreCachedHttpException(parsed.data);
      this.logger.trace(`returning cached error response. key: "${idempotencyKey}"`);

      throw restored;
    }

    return of(parsed.data);
  }

  private async handleNewRequest(
    context: ExecutionContext,
    next: CallHandler,
    bodyHash: string
  ): Promise<Observable<unknown>> {
    const cacheKey = this.getCacheKey(context);
    const idempotencyKey = this.getIdempotencyKey(context) ?? '';

    return next.handle().pipe(
      map(async (response) => {
        const httpResponse = context.switchToHttp().getResponse();
        const { statusCode } = httpResponse;

        // Cache the success response and return it
        await this.setCache(
          cacheKey,
          { status: ReqStatusEnum.SUCCESS, bodyHash, statusCode, data: response },
          IDEMPOTENCY_CACHE_TTL
        );
        this.logger.trace(`cached the success response for idempotency key: "${idempotencyKey}"`);
        this.setHeaders(httpResponse, { [HttpResponseHeaderKeysEnum.IDEMPOTENCY_KEY]: idempotencyKey });

        return response;
      }),
      catchError((err) => {
        this.setCache(
          cacheKey,
          {
            status: ReqStatusEnum.ERROR,
            bodyHash,
            data: serializeCachedHttpError(err),
          },
          IDEMPOTENCY_CACHE_TTL
        ).catch(() => {});
        this.logger.trace(`cached the error response for idempotency key: "${idempotencyKey}"`);
        this.setHeaders(context.switchToHttp().getResponse(), {
          [HttpResponseHeaderKeysEnum.IDEMPOTENCY_KEY]: idempotencyKey,
        });

        throw err;
      })
    );
  }
}

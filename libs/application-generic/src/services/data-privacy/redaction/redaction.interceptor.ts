import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NestInterceptor,
} from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { ModuleRef, Reflector } from '@nestjs/core';
import { HIDDEN_SEARCH_MESSAGE, type UserSessionData } from '@novu/shared';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { PinoLogger } from '../../../logging';
import { REDACTION_SERVICE } from '../../../utils/constants';
import { type IRedactionService, type RedactionPolicy, UNRESTRICTED_POLICY } from './redaction-policy';
import type { Redactor } from './redactor';
import { getCustomerDataSearchFields } from './searches-customer-data.decorator';

/** The metadata key `@SensitiveResource` stores the route's redactor under. */
export const SENSITIVE_RESOURCE = 'novu:sensitiveResource';

/** The request as the redaction interceptor leaves it: the caller's policy, resolved once, for the write guards. */
export type RedactionRequest = {
  user?: UserSessionData;
  query?: Record<string, unknown>;
  redactionPolicy?: RedactionPolicy;
};

type RouteArgument = { index: number; data?: unknown };

/**
 * Masks a `@SensitiveResource` route's response for a caller Hide restricts, and refuses their searches by hidden
 * values. Without the Enterprise `REDACTION_SERVICE` (Community) every caller is unrestricted. A redactor that throws
 * fails the request with a 500: the unmasked response is never sent.
 */
@Injectable()
export class RedactionInterceptor implements NestInterceptor {
  /** The Enterprise service once looked up: `null` when none is bound. */
  private redactionService: IRedactionService | null | undefined;

  constructor(
    private readonly reflector: Reflector,
    private readonly logger: PinoLogger,
    private readonly moduleRef: ModuleRef
  ) {
    this.logger.setContext(RedactionInterceptor.name);
  }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const redactor = this.reflector.get<Redactor<unknown> | undefined>(SENSITIVE_RESOURCE, context.getHandler());
    const request = context.switchToHttp().getRequest<RedactionRequest>();

    request.redactionPolicy ??= await this.getPolicy(request);
    const policy = request.redactionPolicy;

    if (!redactor || !policy.restricted) {
      return next.handle();
    }

    assertSortAllowed(request);
    assertSearchAllowed(context, request, policy);

    return next.handle().pipe(
      map((response) => {
        try {
          return redactor.redact(response, policy);
        } catch (error) {
          this.logFailure(context, redactor, error);

          throw new InternalServerErrorException();
        }
      })
    );
  }

  private async getPolicy(request: RedactionRequest): Promise<RedactionPolicy> {
    const redactionService = this.getRedactionService();

    if (!redactionService || !request.user) {
      return UNRESTRICTED_POLICY;
    }

    return redactionService.getPolicy(request.user);
  }

  /**
   * Looks the Enterprise service up in every module, as the other Enterprise services are, so it's found whichever
   * module provides it. Looked up on the first request, once every module is loaded.
   */
  private getRedactionService(): IRedactionService | null {
    if (this.redactionService === undefined) {
      try {
        this.redactionService = this.moduleRef.get<IRedactionService>(REDACTION_SERVICE, { strict: false });
      } catch {
        this.redactionService = null;
      }
    }

    return this.redactionService;
  }

  /** Logs where redaction failed and why, never a value: only the stack's frames, since its message can quote one. */
  private logFailure(context: ExecutionContext, redactor: Redactor<unknown>, error: unknown): void {
    const frames = error instanceof Error ? error.stack?.split('\n').filter((line) => line.startsWith('    at ')) : [];

    this.logger.error(
      {
        route: `${context.getClass().name}.${context.getHandler().name}`,
        redactor: redactor.name,
        errorName: error instanceof Error ? error.name : typeof error,
        stack: frames?.join('\n'),
      },
      'redactionFailed'
    );
  }
}

/**
 * The sort keys that rank rows by nothing Hide hides: IDs and timestamps. A list sorted by any other field, such as
 * `email`, shows where a hidden value falls next to one the caller saved, which finds it as a search would.
 */
const VISIBLE_SORT_KEYS = new Set(['_id', 'createdAt', 'updatedAt', 'lastActivityAt']);

/** The 403 for a sort by any other key. */
export const HIDDEN_SORT_MESSAGE = 'Hidden values can’t be sorted by. Sort by ID or by date.';

/** Refuses a restricted caller's `orderBy` other than an ID or a timestamp. */
function assertSortAllowed(request: RedactionRequest): void {
  const orderBy = request.query?.orderBy;

  if (isSearchValue(orderBy) && !VISIBLE_SORT_KEYS.has(String(orderBy))) {
    throw new ForbiddenException(HIDDEN_SORT_MESSAGE);
  }
}

/**
 * Refuses a search by a hidden value: a field of the route's `@Query()` DTO marked `@SearchesCustomerData`, used in
 * this request while its data class is hidden from the caller.
 */
function assertSearchAllowed(
  context: ExecutionContext,
  request: RedactionRequest,
  policy: Extract<RedactionPolicy, { restricted: true }>
): void {
  const controller = context.getClass();
  const handlerName = context.getHandler().name;
  const routeArguments: Record<string, RouteArgument> =
    Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, handlerName) ?? {};
  const parameterTypes: unknown[] = Reflect.getMetadata('design:paramtypes', controller.prototype, handlerName) ?? [];

  for (const [key, { index, data }] of Object.entries(routeArguments)) {
    const isWholeQuery = key.split(':')[0] === String(RouteParamtypes.QUERY) && data === undefined;
    if (!isWholeQuery) {
      continue;
    }

    for (const { property, dataClasses } of getCustomerDataSearchFields(parameterTypes[index])) {
      const searchesHiddenData = dataClasses.some((dataClass) => policy.modes[dataClass] !== 'visible');

      if (searchesHiddenData && isSearchValue(request.query?.[property])) {
        throw new ForbiddenException(HIDDEN_SEARCH_MESSAGE);
      }
    }
  }
}

function isSearchValue(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0;
  }

  return value !== undefined && value !== null && value !== '';
}

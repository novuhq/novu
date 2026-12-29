import { applyDecorators, SetMetadata, UseInterceptors } from '@nestjs/common';
import { RedactionInterceptor, SENSITIVE_RESOURCE } from './redaction.interceptor';
import type { Redactor } from './redactor';

type IsAny<T> = 0 extends 1 & T ? true : false;
type Equals<A, B> = (<G>() => G extends A ? 1 : 2) extends <G>() => G extends B ? 1 : 2 ? true : false;
type Resolved<R> = R extends Promise<infer U> ? U : R;

type ReturnsExactly<M, T> = IsAny<T> extends true
  ? false
  : M extends (...args: never[]) => infer R
    ? Equals<Resolved<R>, T>
    : false;

/** What the build reports on a route that doesn't return exactly the type its redactor redacts. */
type SensitiveResourceMismatch<T> = {
  '@SensitiveResource: the route must return exactly the type its redactor redacts, or a Promise of it': T;
};

/**
 * Marks a route whose response carries customer data: for a caller Hide restricts, the redactor masks the response
 * and the route refuses searches by hidden values. The route must return exactly the redactor's type, or a Promise
 * of it, so a different DTO, a wrapper, a bare array or `any` fails the build. Write it above any other
 * `@UseInterceptors` on the method: decorators apply bottom-up, so its interceptor then runs innermost and redacts
 * the response before any other interceptor sees it.
 */
export function SensitiveResource<T>(redactor: Redactor<T>) {
  const decorate = applyDecorators(SetMetadata(SENSITIVE_RESOURCE, redactor), UseInterceptors(RedactionInterceptor));

  return <M extends (...args: never[]) => unknown>(
    target: object,
    propertyKey: string | symbol,
    descriptor: TypedPropertyDescriptor<M> &
      (ReturnsExactly<M, T> extends true ? unknown : SensitiveResourceMismatch<T>)
  ): void => {
    decorate(target, propertyKey, descriptor);
  };
}

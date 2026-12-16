/**
 * The `@ts-expect-error` cases below are the build failures the marker and the redactor types promise. Vitest doesn't
 * typecheck, so `tsc` over this file proves them: it fails when a case stops being an error.
 */
import { UseInterceptors } from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { DataClassEnum, type RedactionNote } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { RedactionInterceptor, SENSITIVE_RESOURCE } from './redaction.interceptor';
import { arrayOf, defineRedactor, listOf, pageOf, when } from './redactor';
import { SensitiveResource } from './sensitive-resource.decorator';

class SubscriberDto {
  subscriberId: string;
  email?: string | null;
  attempts: number;
  data?: Record<string, unknown>;
  rawBody?: string;
  redaction?: RedactionNote;
}

class OtherDto {
  identifier: string;
}

class WiderSubscriberDto extends SubscriberDto {
  phone?: string;
}

class SubscribersPageDto {
  data: SubscriberDto[];
  totalCount: number;
}

const SubscriberRedactor = defineRedactor<SubscriberDto>(
  {
    subscriberId: 'visible',
    email: DataClassEnum.SUBSCRIBER_PROFILE,
    attempts: 'visible',
    data: { block: DataClassEnum.SUBSCRIBER_PROFILE },
    rawBody: { block: DataClassEnum.PAYLOAD, json: true },
  },
  'SubscriberDto'
);

const SubscribersPageRedactor = defineRedactor<SubscribersPageDto>({
  data: listOf(SubscriberRedactor),
  totalCount: 'visible',
});

const subscriber = (): SubscriberDto => ({ subscriberId: 's', attempts: 0 });

class ExactRoutes {
  @SensitiveResource(SubscriberRedactor)
  get(): SubscriberDto {
    return subscriber();
  }

  @SensitiveResource(SubscriberRedactor)
  async getAsync(): Promise<SubscriberDto> {
    return subscriber();
  }

  @SensitiveResource(arrayOf(SubscriberRedactor))
  list(): Promise<SubscriberDto[]> {
    return Promise.resolve([subscriber()]);
  }

  @SensitiveResource(SubscribersPageRedactor)
  page(_query: unknown): Promise<SubscribersPageDto> {
    return Promise.resolve({ data: [], totalCount: 0 });
  }

  @SensitiveResource(pageOf(SubscriberRedactor, 'data'))
  inlinePage(): Promise<{ data: SubscriberDto[] }> {
    return Promise.resolve({ data: [] });
  }
}

class MismatchedRoutes {
  // @ts-expect-error another DTO
  @SensitiveResource(SubscriberRedactor)
  other(): OtherDto {
    return { identifier: 'x' };
  }

  // @ts-expect-error a structurally wider DTO
  @SensitiveResource(SubscriberRedactor)
  wider(): Promise<WiderSubscriberDto> {
    return Promise.resolve(subscriber());
  }

  // @ts-expect-error a wrapper around the DTO
  @SensitiveResource(SubscriberRedactor)
  wrapper(): Promise<{ data: SubscriberDto }> {
    return Promise.resolve({ data: subscriber() });
  }

  // @ts-expect-error a bare array of the DTO
  @SensitiveResource(SubscriberRedactor)
  bareArray(): Promise<SubscriberDto[]> {
    return Promise.resolve([]);
  }

  // @ts-expect-error any
  @SensitiveResource(SubscriberRedactor)
  // biome-ignore lint/suspicious/noExplicitAny: the case under test
  untyped(): Promise<any> {
    return Promise.resolve(subscriber());
  }

  // @ts-expect-error a page with other fields than the redactor's
  @SensitiveResource(pageOf(SubscriberRedactor, 'data'))
  pageWithCount(): Promise<SubscribersPageDto> {
    return Promise.resolve({ data: [], totalCount: 0 });
  }
}

const fieldRuleCases = [
  // @ts-expect-error a field without a rule
  defineRedactor<SubscriberDto>({ subscriberId: 'visible', email: 'visible', attempts: 'visible', data: 'visible' }),
  defineRedactor<OtherDto>({
    identifier: 'visible',
    // @ts-expect-error a rule for a field the type doesn't have
    phone: DataClassEnum.SUBSCRIBER_PROFILE,
  }),
  defineRedactor<SubscriberDto>({
    subscriberId: 'visible',
    email: 'visible',
    // @ts-expect-error a value rule on a number: value rules take strings, objects are blocks
    attempts: DataClassEnum.SUBSCRIBER_PROFILE,
    data: 'visible',
    rawBody: 'visible',
  }),
  defineRedactor<SubscriberDto>({
    subscriberId: 'visible',
    // @ts-expect-error an object block on a string
    email: { block: DataClassEnum.SUBSCRIBER_PROFILE },
    attempts: 'visible',
    // @ts-expect-error a value rule on an object
    data: DataClassEnum.SUBSCRIBER_PROFILE,
    rawBody: 'visible',
  }),
  defineRedactor<SubscriberDto>({
    subscriberId: 'visible',
    email: 'visible',
    attempts: 'visible',
    // @ts-expect-error a JSON block on an object
    data: { block: DataClassEnum.SUBSCRIBER_PROFILE, json: true },
    rawBody: 'visible',
  }),
  defineRedactor<SubscriberDto>({
    subscriberId: 'visible',
    email: 'visible',
    attempts: 'visible',
    data: 'visible',
    rawBody: 'visible',
    // @ts-expect-error the engine writes the note, so it takes no rule
    redaction: 'visible',
  }),
  // @ts-expect-error without its type, a redactor takes no rules
  defineRedactor({ subscriberId: 'visible' }),
  defineRedactor<SubscriberDto>({
    subscriberId: 'visible',
    // @ts-expect-error the predicate gets the field's value and its object, typed
    email: when((_email, parent) => parent.missing === true, DataClassEnum.SUBSCRIBER_PROFILE, 'visible'),
    attempts: 'visible',
    data: 'visible',
    rawBody: 'visible',
  }),
  defineRedactor<SubscriberDto>({
    subscriberId: 'visible',
    // @ts-expect-error a rule for when the predicate doesn't hold is required, so no case is shown by default
    email: when((_email, parent) => parent.subscriberId === 'sub-1', 'visible'),
    attempts: 'visible',
    data: 'visible',
    rawBody: 'visible',
  }),
  // @ts-expect-error a field the response carries beyond its DTO needs a rule too
  defineRedactor<SubscriberDto, { __v?: number }>({
    subscriberId: 'visible',
    email: 'visible',
    attempts: 'visible',
    data: 'visible',
    rawBody: 'visible',
  }),
  defineRedactor<SubscriberDto, { __v?: number }>({
    subscriberId: 'visible',
    email: 'visible',
    attempts: 'visible',
    data: 'visible',
    rawBody: 'visible',
    // @ts-expect-error a field the response carries beyond its DTO takes the rules of its type
    __v: DataClassEnum.SUBSCRIBER_PROFILE,
  }),
];

class OtherInterceptor {}

class DecoratedOrder {
  @SensitiveResource(SubscriberRedactor)
  @UseInterceptors(OtherInterceptor)
  get(): SubscriberDto {
    return subscriber();
  }
}

describe('SensitiveResource', () => {
  it('stores the redactor on the route and attaches the redaction interceptor', () => {
    expect(Reflect.getMetadata(SENSITIVE_RESOURCE, ExactRoutes.prototype.get)).toBe(SubscriberRedactor);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, ExactRoutes.prototype.get)).toEqual([RedactionInterceptor]);
  });

  it('runs its interceptor innermost when written above the other interceptors of the route', () => {
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, DecoratedOrder.prototype.get)).toEqual([
      OtherInterceptor,
      RedactionInterceptor,
    ]);
  });

  it('accepts every redactor the type cases build', () => {
    expect(MismatchedRoutes).toBeDefined();
    expect(fieldRuleCases).toHaveLength(11);
  });
});

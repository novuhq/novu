import { Controller, ForbiddenException, Get, InternalServerErrorException, Module, Query } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { ExternalContextCreator } from '@nestjs/core/helpers/external-context-creator';
import { RouteParamsFactory } from '@nestjs/core/router/route-params-factory';
import { Test } from '@nestjs/testing';
import {
  createSensitiveFieldMatcher,
  DataClassEnum,
  HIDDEN_SEARCH_MESSAGE,
  HIDDEN_VALUE,
  type HideMode,
  type UserSessionData,
} from '@novu/shared';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { PinoLogger } from '../../../logging';
import { REDACTION_SERVICE } from '../../../utils/constants';
import { HIDDEN_SORT_MESSAGE, type RedactionRequest } from './redaction.interceptor';
import { type IRedactionService, type RedactionPolicy, UNRESTRICTED_POLICY } from './redaction-policy';
import { arrayOf, custom, defineRedactor } from './redactor';
import { SearchesCustomerData } from './searches-customer-data.decorator';
import { SensitiveResource } from './sensitive-resource.decorator';

class ProfileDto {
  subscriberId: string;
  email: string;
}

class SearchQueryDto {
  @SearchesCustomerData(DataClassEnum.MESSAGE_CONTENT, DataClassEnum.SUBSCRIBER_PROFILE)
  search?: string;
}

class ListProfilesQueryDto extends SearchQueryDto {
  subscriberId?: string;

  @SearchesCustomerData(DataClassEnum.SUBSCRIBER_PROFILE)
  email?: string;
}

const ProfileRedactor = defineRedactor<ProfileDto>(
  { subscriberId: 'visible', email: DataClassEnum.SUBSCRIBER_PROFILE },
  'ProfileDto'
);

const SECRET_EMAIL = 'jane@acme.com';

const QuotingRedactor = defineRedactor<ProfileDto>(
  {
    subscriberId: 'visible',
    email: custom((email) => {
      throw new Error(`Can't read\n${email}`);
    }),
  },
  'QuotingRedactor'
);

/** Stands in for a controller whose routes return customer data. */
@Controller('profiles')
class StandInController {
  response: unknown = { subscriberId: 'sub-1', email: SECRET_EMAIL };
  calls = 0;

  @Get(':id')
  @SensitiveResource(ProfileRedactor)
  getProfile(): ProfileDto {
    this.calls += 1;

    return this.response as ProfileDto;
  }

  @Get()
  @SensitiveResource(arrayOf(ProfileRedactor))
  async listProfiles(@Query() _query: ListProfilesQueryDto): Promise<ProfileDto[]> {
    this.calls += 1;

    return [this.response as ProfileDto];
  }

  @Get(':id/quoted')
  @SensitiveResource(QuotingRedactor)
  getQuotedProfile(): ProfileDto {
    return this.response as ProfileDto;
  }
}

@Module({})
class RoutesModule {}

@Module({})
class EnterpriseModule {}

function restricted(subscriberProfile: HideMode, messageContent: HideMode = 'visible'): RedactionPolicy {
  const modes = Object.fromEntries(Object.values(DataClassEnum).map((dataClass) => [dataClass, 'visible']));

  return {
    restricted: true,
    modes: {
      ...modes,
      [DataClassEnum.SUBSCRIBER_PROFILE]: subscriberProfile,
      [DataClassEnum.MESSAGE_CONTENT]: messageContent,
    } as Record<DataClassEnum, HideMode>,
    matcher: createSensitiveFieldMatcher([]),
    ownSubscriberIds: [],
  };
}

const USER = { _id: 'user', organizationId: 'org', environmentId: 'env' } as UserSessionData;

/**
 * The routes in one module and the Enterprise service in another that neither exports it nor is global, so the
 * interceptor must find it across modules.
 */
async function createHarness(redactionService?: IRedactionService) {
  const logger = { setContext: vi.fn(), error: vi.fn() };
  const routes = {
    module: RoutesModule,
    // A provider as well, because the external context creator finds the route's module through its providers.
    providers: [StandInController, { provide: PinoLogger, useValue: logger }],
  };
  const enterprise = {
    module: EnterpriseModule,
    providers: [{ provide: REDACTION_SERVICE, useValue: redactionService }],
  };
  const moduleRef = await Test.createTestingModule({
    imports: redactionService ? [routes, enterprise] : [routes],
  }).compile();

  const controller = moduleRef.get(StandInController);
  const contextCreator = moduleRef.get(ExternalContextCreator, { strict: false });
  const routeParams = new RouteParamsFactory();
  // The external context creator passes the handler's arguments as an array; the HTTP factory takes them by name.
  const paramsFactory = {
    exchangeKeyForValue: (type: number, data: string, [req, res, next]: [object, unknown, () => void]) =>
      routeParams.exchangeKeyForValue(type, data, { req, res, next }),
  };

  /** Calls a route through Nest's interceptor pipeline, as an HTTP request would. */
  const call = (route: 'getProfile' | 'listProfiles' | 'getQuotedProfile', request: RedactionRequest) => {
    const handler = contextCreator.create(
      controller,
      controller[route],
      route,
      ROUTE_ARGS_METADATA,
      paramsFactory,
      undefined,
      undefined,
      { guards: false, interceptors: true, filters: false },
      'http'
    );

    return handler(request, {}, () => undefined);
  };

  return { controller, logger, call };
}

describe('RedactionInterceptor', () => {
  let getPolicy: Mock<IRedactionService['getPolicy']>;

  beforeEach(() => {
    getPolicy = vi.fn<IRedactionService['getPolicy']>(async () => restricted('all'));
  });

  it('masks the response for a restricted caller', async () => {
    const { call } = await createHarness({ getPolicy });

    const response = await call('getProfile', { user: USER, query: {} });

    expect(response).toEqual({
      subscriberId: 'sub-1',
      email: HIDDEN_VALUE,
      redaction: { hidden: ['email'], wholeBlocks: [], filtered: [] },
    });
    expect(getPolicy).toHaveBeenCalledWith(USER);
  });

  it('passes the response through for an unrestricted caller', async () => {
    getPolicy.mockResolvedValue(UNRESTRICTED_POLICY);
    const { call } = await createHarness({ getPolicy });

    expect(await call('getProfile', { user: USER, query: {} })).toEqual({ subscriberId: 'sub-1', email: SECRET_EMAIL });
  });

  it('passes the response through without the Enterprise service, leaving the policy unrestricted', async () => {
    const { call } = await createHarness();
    const request: RedactionRequest = { user: USER, query: { email: SECRET_EMAIL } };

    expect(await call('listProfiles', request)).toEqual([{ subscriberId: 'sub-1', email: SECRET_EMAIL }]);
    expect(request.redactionPolicy).toBe(UNRESTRICTED_POLICY);
  });

  it('resolves the policy once per request and leaves it on the request for the write guards', async () => {
    const policy = restricted('all');
    getPolicy.mockResolvedValue(policy);
    const { call } = await createHarness({ getPolicy });
    const request: RedactionRequest = { user: USER, query: {} };

    await call('getProfile', request);
    await call('getProfile', request);

    expect(getPolicy).toHaveBeenCalledTimes(1);
    expect(request.redactionPolicy).toBe(policy);
  });

  it('fails with a 500 and logs no value when the redactor throws, never sending the unmasked response', async () => {
    const { call, controller, logger } = await createHarness({ getPolicy });
    controller.response = SECRET_EMAIL;

    await expect(call('getProfile', { user: USER, query: {} })).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        route: 'StandInController.getProfile',
        redactor: 'ProfileDto',
        errorName: 'TypeError',
      }),
      'redactionFailed'
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(SECRET_EMAIL);
  });

  it('logs only the stack frames of an error whose message quotes a value', async () => {
    const { call, logger } = await createHarness({ getPolicy });

    await expect(call('getQuotedProfile', { user: USER, query: {} })).rejects.toBeInstanceOf(
      InternalServerErrorException
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        redactor: 'QuotingRedactor',
        errorName: 'Error',
        stack: expect.stringContaining('at '),
      }),
      'redactionFailed'
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(SECRET_EMAIL);
  });

  describe('searches', () => {
    it('refuses a search by a hidden value with a 403, before the handler runs', async () => {
      const { call, controller } = await createHarness({ getPolicy });

      const searching = call('listProfiles', { user: USER, query: { email: SECRET_EMAIL } });

      await expect(searching).rejects.toBeInstanceOf(ForbiddenException);
      await expect(searching).rejects.toThrow(HIDDEN_SEARCH_MESSAGE);
      expect(HIDDEN_SEARCH_MESSAGE).toBe('Hidden values can’t be searched. Search by subscriber ID.');
      expect(controller.calls).toBe(0);
    });

    it('allows a search by subscriber ID, and an empty value of a marked field', async () => {
      const { call } = await createHarness({ getPolicy });

      expect(await call('listProfiles', { user: USER, query: { subscriberId: 'sub-1', email: '' } })).toEqual([
        { subscriberId: 'sub-1', email: HIDDEN_VALUE, redaction: { hidden: ['email'], wholeBlocks: [], filtered: [] } },
      ]);
    });

    it('allows a search by a value whose class the caller sees', async () => {
      getPolicy.mockResolvedValue(restricted('visible'));
      const { call } = await createHarness({ getPolicy });

      expect(await call('listProfiles', { user: USER, query: { email: SECRET_EMAIL } })).toHaveLength(1);
    });

    it('refuses a field that searches several classes while any of them is hidden, inherited fields included', async () => {
      getPolicy.mockResolvedValue(restricted('visible', 'all'));
      const { call } = await createHarness({ getPolicy });

      await expect(call('listProfiles', { user: USER, query: { search: 'Your code' } })).rejects.toThrow(
        HIDDEN_SEARCH_MESSAGE
      );
    });

    it('allows an unrestricted caller to search by any value', async () => {
      getPolicy.mockResolvedValue(UNRESTRICTED_POLICY);
      const { call } = await createHarness({ getPolicy });

      expect(await call('listProfiles', { user: USER, query: { email: SECRET_EMAIL } })).toHaveLength(1);
    });
  });

  describe('sorting', () => {
    it('refuses a sort by a customer field, which ranks rows by its hidden value, before the handler runs', async () => {
      const { call, controller } = await createHarness({ getPolicy });

      // A repeated `orderBy` arrives as an array, which names no single key.
      for (const orderBy of ['email', 'data.plan', 'title', ['_id', 'email']]) {
        const sorting = call('listProfiles', { user: USER, query: { orderBy } });

        await expect(sorting).rejects.toBeInstanceOf(ForbiddenException);
        await expect(sorting).rejects.toThrow(HIDDEN_SORT_MESSAGE);
      }
      expect(HIDDEN_SORT_MESSAGE).toBe('Hidden values can’t be sorted by. Sort by ID or by date.');
      expect(controller.calls).toBe(0);
    });

    it('allows a sort by an ID or a timestamp', async () => {
      const { call } = await createHarness({ getPolicy });

      for (const orderBy of ['_id', 'createdAt', 'updatedAt', 'lastActivityAt', '']) {
        expect(await call('listProfiles', { user: USER, query: { orderBy } })).toHaveLength(1);
      }
    });

    it('allows an unrestricted caller to sort by any field', async () => {
      getPolicy.mockResolvedValue(UNRESTRICTED_POLICY);
      const { call } = await createHarness({ getPolicy });

      expect(await call('listProfiles', { user: USER, query: { orderBy: 'email' } })).toHaveLength(1);
    });
  });
});

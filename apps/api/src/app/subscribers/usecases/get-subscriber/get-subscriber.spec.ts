import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { buildSubscriberKey, CacheService } from '@novu/application-generic';
import { SubscribersService, UserSession } from '@novu/testing';
import { expect } from 'chai';
import { SharedModule } from '../../../shared/shared.module';
import { SubscribersV1Module } from '../../subscribersV1.module';
import { GetSubscriberCommand } from './get-subscriber.command';
import { GetSubscriber } from './get-subscriber.usecase';

describe('Get Subscriber', () => {
  let useCase: GetSubscriber;
  let cacheService: CacheService;
  let session: UserSession;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SharedModule, SubscribersV1Module],
      providers: [],
    }).compile();

    session = new UserSession();
    await session.initialize();

    useCase = moduleRef.get<GetSubscriber>(GetSubscriber);
    cacheService = moduleRef.get<CacheService>(CacheService);
  });

  it('should get a subscriber', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();
    const res = await useCase.execute(
      GetSubscriberCommand.create({
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        organizationId: session.organization._id,
      })
    );
    expect(res.subscriberId).to.equal(subscriber.subscriberId);
  });

  it('should get a not found exception if subscriber does not exist', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);

    try {
      await useCase.execute(
        GetSubscriberCommand.create({
          subscriberId: 'invalid-subscriber-id',
          environmentId: session.environment._id,
          organizationId: session.organization._id,
        })
      );
      throw new Error('Should not reach here');
    } catch (e) {
      expect(e).to.be.instanceOf(NotFoundException);
      expect(e.message).to.eql("Subscriber 'invalid-subscriber-id' was not found");
    }
  });

  it('should not cache a miss, so a subscriber created after the lookup is found', async () => {
    const subscriberId = 'created-after-lookup';
    const command = GetSubscriberCommand.create({
      subscriberId,
      environmentId: session.environment._id,
      organizationId: session.organization._id,
    });
    const cacheKey = buildSubscriberKey({ _environmentId: session.environment._id, subscriberId });

    // With the cache off, a lookup stores nothing and this test proves nothing.
    expect(cacheService.cacheEnabled()).to.equal(true);

    const miss = await useCase.execute(command).catch((error) => error);
    expect(miss).to.be.instanceOf(NotFoundException);
    expect(await cacheService.get(cacheKey)).to.equal(null);

    // Created with no cache invalidation, like the bulk create. A lookup that races a creation sees the same state.
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    await subscriberService.createSubscriber({ subscriberId });

    const found = await useCase.execute(command);
    expect(found.subscriberId).to.equal(subscriberId);
  });
});

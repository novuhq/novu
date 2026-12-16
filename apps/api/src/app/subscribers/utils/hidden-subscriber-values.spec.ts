import { BadRequestException } from '@nestjs/common';
import type { RedactionRequest } from '@novu/application-generic';
import { SubscriberEntity, SubscriberRepository } from '@novu/dal';
import {
  ChatProviderIdEnum,
  createSensitiveFieldMatcher,
  HIDDEN_VALUE,
  PushProviderIdEnum,
  resolveDataPrivacySettings,
  resolveHideModes,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { restoreHiddenChannelCredentials, restoreHiddenSubscriberFields } from './hidden-subscriber-values';

// Which callers are checked and the create refusal are the shared guard's (application-generic hidden-values.spec.ts).

const H = HIDDEN_VALUE;
const SCOPE = { environmentId: 'env-1', organizationId: 'org-1', subscriberId: 'user-123' };

const restricted: RedactionRequest = {
  redactionPolicy: {
    restricted: true,
    modes: resolveHideModes(resolveDataPrivacySettings({ hide: { enabled: true } })),
    matcher: createSensitiveFieldMatcher([]),
  },
};

function storedSubscriber(): SubscriberEntity {
  return Object.assign(new SubscriberEntity(), {
    _id: 'subscriber-1',
    subscriberId: 'user-123',
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    phone: '+15550100',
    data: { plan: 'pro', region: 'eu' },
    channels: [
      {
        providerId: ChatProviderIdEnum.Slack,
        _integrationId: 'integration-1',
        credentials: { webhookUrl: 'https://hooks.slack.com/T/B/x' },
      },
      {
        providerId: PushProviderIdEnum.FCM,
        _integrationId: 'integration-2',
        credentials: { deviceTokens: ['token-a', 'token-b'] },
      },
    ],
  });
}

function repositoryReturning(stored: SubscriberEntity | null) {
  const repository = sinon.createStubInstance(SubscriberRepository);
  repository.findOne.resolves(stored);

  return repository;
}

async function expectBadRequest(promise: Promise<unknown>, message: string): Promise<void> {
  try {
    await promise;
    expect.fail('Expected a 400');
  } catch (error) {
    expect(error).to.be.instanceOf(BadRequestException);
    expect(error.message).to.equal(message);
  }
}

describe('Hidden subscriber values on writes', () => {
  afterEach(() => {
    sinon.restore();
  });

  describe('restoreHiddenSubscriberFields', () => {
    it('restores each hidden value a restricted caller sent from the stored subscriber, keeping their changes', async () => {
      const repository = repositoryReturning(storedSubscriber());

      const restored = await restoreHiddenSubscriberFields(
        restricted,
        { firstName: 'Augusta', lastName: H, phone: H, data: { plan: H, region: 'us' } },
        repository,
        SCOPE
      );

      expect(restored).to.deep.equal({
        firstName: 'Augusta',
        lastName: 'Lovelace',
        phone: '+15550100',
        data: { plan: 'pro', region: 'us' },
      });
    });

    it('reads the stored subscriber by environment, organization and subscriber ID', async () => {
      const repository = repositoryReturning(storedSubscriber());

      await restoreHiddenSubscriberFields(restricted, { email: H }, repository, SCOPE);

      expect(
        repository.findOne.calledOnceWithExactly({
          _environmentId: 'env-1',
          _organizationId: 'org-1',
          subscriberId: 'user-123',
        })
      ).to.be.true;
    });

    it('restores channel credentials from the stored channel of the same provider, whatever its position', async () => {
      const repository = repositoryReturning(storedSubscriber());

      const restored = await restoreHiddenSubscriberFields(
        restricted,
        { channels: [{ providerId: PushProviderIdEnum.FCM, credentials: { deviceTokens: [H, 'token-c'] } }] },
        repository,
        SCOPE
      );

      expect(restored.channels).to.deep.equal([
        { providerId: PushProviderIdEnum.FCM, credentials: { deviceTokens: ['token-a', 'token-c'] } },
      ]);
    });

    it('refuses every hidden value when the subscriber is not found', async () => {
      await expectBadRequest(
        restoreHiddenSubscriberFields(restricted, { email: H }, repositoryReturning(null), SCOPE),
        "Hidden values can't be saved: email. Leave hidden fields out."
      );
    });
  });

  describe('restoreHiddenChannelCredentials', () => {
    it('restores the credentials from the stored channel of that provider', async () => {
      const restored = await restoreHiddenChannelCredentials(
        restricted,
        { providerId: ChatProviderIdEnum.Slack, credentials: { webhookUrl: H } },
        repositoryReturning(storedSubscriber()),
        SCOPE
      );

      expect(restored).to.deep.equal({
        providerId: ChatProviderIdEnum.Slack,
        credentials: { webhookUrl: 'https://hooks.slack.com/T/B/x' },
      });
    });

    it('refuses hidden credentials when several stored channels share the provider', async () => {
      const stored = storedSubscriber();
      stored.channels?.push({
        providerId: ChatProviderIdEnum.Slack,
        _integrationId: 'integration-3',
        credentials: { webhookUrl: 'https://hooks.slack.com/T/B/y' },
      });

      await expectBadRequest(
        restoreHiddenChannelCredentials(
          restricted,
          { providerId: ChatProviderIdEnum.Slack, credentials: { webhookUrl: H } },
          repositoryReturning(stored),
          SCOPE
        ),
        "Hidden values can't be saved: credentials.webhookUrl. Leave hidden fields out."
      );
    });

    it('refuses hidden credentials for a provider with no stored channel', async () => {
      await expectBadRequest(
        restoreHiddenChannelCredentials(
          restricted,
          { providerId: ChatProviderIdEnum.Discord, credentials: { webhookUrl: H } },
          repositoryReturning(storedSubscriber()),
          SCOPE
        ),
        "Hidden values can't be saved: credentials.webhookUrl. Leave hidden fields out."
      );
    });
  });
});

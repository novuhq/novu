import { BadRequestException, NotFoundException } from '@nestjs/common';
import { buildRedactionPolicy, type RedactionRequest } from '@novu/application-generic';
import { SubscriberEntity } from '@novu/dal';
import { ChatProviderIdEnum, HIDDEN_VALUE, PushProviderIdEnum, resolveDataPrivacySettings } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { restoreHiddenChannelCredentials, restoreHiddenSubscriberFields } from './hidden-subscriber-values';

// Which callers are checked and the create refusal are the shared guard's (application-generic hidden-values.spec.ts).

const H = HIDDEN_VALUE;
const restricted: RedactionRequest = {
  redactionPolicy: buildRedactionPolicy(resolveDataPrivacySettings({ hide: { enabled: true } })),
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

/** The route's GET use case, as the guards call it. */
function loading(stored: SubscriberEntity) {
  return sinon.stub<[], Promise<SubscriberEntity>>().resolves(stored);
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
      const restored = await restoreHiddenSubscriberFields(
        restricted,
        { firstName: 'Augusta', lastName: H, phone: H, data: { plan: H, region: 'us' } },
        loading(storedSubscriber())
      );

      expect(restored).to.deep.equal({
        firstName: 'Augusta',
        lastName: 'Lovelace',
        phone: '+15550100',
        data: { plan: 'pro', region: 'us' },
      });
    });

    it('reads the stored subscriber once, and only when a restricted caller sent a hidden value', async () => {
      const masked = loading(storedSubscriber());
      const unmasked = loading(storedSubscriber());

      await restoreHiddenSubscriberFields(restricted, { email: H, phone: H }, masked);
      await restoreHiddenSubscriberFields(restricted, { email: 'augusta@example.com' }, unmasked);

      expect(masked.calledOnce).to.be.true;
      expect(unmasked.called).to.be.false;
    });

    it('restores channel credentials from the stored channel of the same provider, whatever its position', async () => {
      const restored = await restoreHiddenSubscriberFields(
        restricted,
        { channels: [{ providerId: PushProviderIdEnum.FCM, credentials: { deviceTokens: [H, 'token-c'] } }] },
        loading(storedSubscriber())
      );

      expect(restored.channels).to.deep.equal([
        { providerId: PushProviderIdEnum.FCM, credentials: { deviceTokens: ['token-a', 'token-c'] } },
      ]);
    });

    it('answers a hidden value for a subscriber that is not found with the GET use case’s 404', async () => {
      const missing = sinon.stub<[], Promise<SubscriberEntity>>().rejects(new NotFoundException('not found'));

      try {
        await restoreHiddenSubscriberFields(restricted, { email: H }, missing);
        expect.fail('Expected a 404');
      } catch (error) {
        expect(error).to.be.instanceOf(NotFoundException);
      }
    });
  });

  describe('restoreHiddenChannelCredentials', () => {
    it('restores the credentials from the stored channel of that provider', async () => {
      const restored = await restoreHiddenChannelCredentials(
        restricted,
        { providerId: ChatProviderIdEnum.Slack, credentials: { webhookUrl: H } },
        loading(storedSubscriber())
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
          loading(stored)
        ),
        "Hidden values can't be saved: credentials.webhookUrl. Leave hidden fields out."
      );
    });

    it('refuses hidden credentials for a provider with no stored channel', async () => {
      await expectBadRequest(
        restoreHiddenChannelCredentials(
          restricted,
          { providerId: ChatProviderIdEnum.Discord, credentials: { webhookUrl: H } },
          loading(storedSubscriber())
        ),
        "Hidden values can't be saved: credentials.webhookUrl. Leave hidden fields out."
      );
    });
  });
});

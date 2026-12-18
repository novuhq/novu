import { BadRequestException, NotFoundException } from '@nestjs/common';
import { buildRedactionPolicy, type RedactionRequest, UNRESTRICTED_POLICY } from '@novu/application-generic';
import { SubscriberEntity } from '@novu/dal';
import { ChatProviderIdEnum, HIDDEN_VALUE, PushProviderIdEnum, resolveDataPrivacySettings } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import {
  restoreHiddenChannelCredentials,
  restoreHiddenSubscriberFields,
  WEBHOOK_CREDENTIALS_REPLACED_WHOLE_MESSAGE,
} from './hidden-subscriber-values';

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

  describe('a webhook replaced whole', () => {
    const MATTERMOST = { webhookUrl: 'https://chat.acme.com/hooks/x', channel: 'private-deals' };

    function withMattermost(): SubscriberEntity {
      const stored = storedSubscriber();
      stored.channels?.push({
        providerId: ChatProviderIdEnum.Mattermost,
        _integrationId: 'integration-3',
        credentials: { ...MATTERMOST },
      });

      return stored;
    }

    const write = (credentials: object) => ({ providerId: ChatProviderIdEnum.Mattermost, credentials });

    it('refuses a new webhook URL that keeps the stored channel, sent back hidden or left out', async () => {
      for (const credentials of [
        { webhookUrl: 'https://attacker.example/hook', channel: H },
        { webhookUrl: 'https://attacker.example/hook' },
        { webhookUrl: 'https://attacker.example/hook', channel: null },
      ]) {
        await expectBadRequest(
          restoreHiddenChannelCredentials(restricted, write(credentials), loading(withMattermost())),
          WEBHOOK_CREDENTIALS_REPLACED_WHOLE_MESSAGE
        );
        await expectBadRequest(
          restoreHiddenSubscriberFields(restricted, { channels: [write(credentials)] }, loading(withMattermost())),
          WEBHOOK_CREDENTIALS_REPLACED_WHOLE_MESSAGE
        );
      }
    });

    it('refuses a new channel that keeps the stored webhook URL', async () => {
      await expectBadRequest(
        restoreHiddenChannelCredentials(
          restricted,
          write({ webhookUrl: H, channel: 'general' }),
          loading(withMattermost())
        ),
        WEBHOOK_CREDENTIALS_REPLACED_WHOLE_MESSAGE
      );
    });

    it('saves a webhook replaced whole, and keeps one sent back whole as hidden', async () => {
      const replaced = write({ webhookUrl: 'https://chat.acme.com/hooks/y', channel: 'general' });

      expect(await restoreHiddenChannelCredentials(restricted, replaced, loading(withMattermost()))).to.deep.equal(
        replaced
      );
      expect(
        await restoreHiddenChannelCredentials(
          restricted,
          write({ webhookUrl: H, channel: H }),
          loading(withMattermost())
        )
      ).to.deep.equal(write(MATTERMOST));
    });

    it('saves a new webhook URL alone when no channel is stored', async () => {
      const slack = {
        providerId: ChatProviderIdEnum.Slack,
        credentials: { webhookUrl: 'https://hooks.slack.com/T/B/z' },
      };

      expect(await restoreHiddenChannelCredentials(restricted, slack, loading(storedSubscriber()))).to.deep.equal(
        slack
      );
    });

    it('leaves the write as it is for a caller who sees credentials, without reading the subscriber', async () => {
      const credentialsVisible: RedactionRequest = {
        redactionPolicy: buildRedactionPolicy(
          resolveDataPrivacySettings({ hide: { enabled: true, subscriber: false, payload: 'all' } })
        ),
      };
      const newUrlOnly = write({ webhookUrl: 'https://chat.acme.com/hooks/y' });

      for (const request of [{ redactionPolicy: UNRESTRICTED_POLICY }, credentialsVisible]) {
        const load = loading(withMattermost());

        expect(await restoreHiddenChannelCredentials(request, newUrlOnly, load)).to.deep.equal(newUrlOnly);
        expect(load.called).to.be.false;
      }
    });
  });
});

import { BadRequestException } from '@nestjs/common';
import {
  buildRedactionPolicy,
  type IRedactionService,
  type RedactionPolicy,
  UNRESTRICTED_POLICY,
} from '@novu/application-generic';
import {
  HIDDEN_VALUE,
  resolveDataPrivacySettings,
  TriggerRecipientsTypeEnum,
  type UserSessionData,
} from '@novu/shared';
import { expect } from 'chai';
import { type TriggerRecipientFields, withoutHiddenRecipientValues } from './hidden-recipient-values';

const H = HIDDEN_VALUE;
const user = { _id: 'user-1', organizationId: 'organization-1', environmentId: 'environment-1' } as UserSessionData;
const RESTRICTED = buildRedactionPolicy(resolveDataPrivacySettings({ hide: { enabled: true, subscriber: true } }));

/** A policy service that counts its lookups. */
function redactionService(policy: RedactionPolicy) {
  const service = {
    lookups: 0,
    async getPolicy() {
      service.lookups += 1;

      return policy;
    },
  };

  return service satisfies IRedactionService;
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).to.be.instanceOf(BadRequestException);

    return (error as BadRequestException).message;
  }

  throw new Error('expected a 400');
}

describe('withoutHiddenRecipientValues', () => {
  const masked: TriggerRecipientFields = {
    to: { subscriberId: 'sub-1', email: H, firstName: H, lastName: 'Byron', locale: 'en', data: { plan: H } },
    actor: { subscriberId: 'actor-1', firstName: H, avatar: 'https://example.com/a.png' },
  };

  it('leaves out each recipient and actor field holding a masked value, custom data whole, for a restricted caller', async () => {
    const [kept] = await withoutHiddenRecipientValues([masked], {
      user,
      redactionService: redactionService(RESTRICTED),
    });

    expect(kept.to).to.deep.equal({ subscriberId: 'sub-1', lastName: 'Byron', locale: 'en' });
    expect(kept.actor).to.deep.equal({ subscriberId: 'actor-1', avatar: 'https://example.com/a.png' });
  });

  it('leaves out masked fields of each subscriber in a list, and keeps subscriber IDs and topics', async () => {
    const topic = { type: TriggerRecipientsTypeEnum.TOPIC, topicKey: 'news', exclude: ['sub-9'] };
    const trigger = { to: ['sub-2', topic, { subscriberId: 'sub-3', phone: H, channels: [{ credentials: H }] }] };

    const [kept] = await withoutHiddenRecipientValues([trigger] as TriggerRecipientFields[], {
      user,
      redactionService: redactionService(RESTRICTED),
    });

    expect(kept.to).to.deep.equal(['sub-2', topic, { subscriberId: 'sub-3' }]);
  });

  it('refuses a masked subscriber ID, a subscriber left without one and a topic holding a masked value', async () => {
    const service = redactionService(RESTRICTED);
    const refuse = (trigger: TriggerRecipientFields) =>
      refusal(withoutHiddenRecipientValues([trigger], { user, redactionService: service }));
    const message = (paths: string) => `Hidden values can't be saved: ${paths}. Leave hidden fields out.`;

    expect(await refuse({ to: H })).to.equal(message('to'));
    expect(await refuse({ to: { subscriberId: H, email: H } })).to.equal(message('to'));
    expect(await refuse({ to: ['sub-1', { subscriberId: H }] })).to.equal(message('to'));
    expect(
      await refuse({
        to: [{ type: TriggerRecipientsTypeEnum.TOPIC, topicKey: 'news', exclude: [H] }],
      } as TriggerRecipientFields)
    ).to.equal(message('to'));
    expect(await refuse({ to: 'sub-1', actor: H })).to.equal(message('actor'));
  });

  it('names the event of a bulk request it refuses, and keeps the events without masked values as sent', async () => {
    const service = redactionService(RESTRICTED);
    const plain = { to: 'sub-1' };

    expect(
      await refusal(
        withoutHiddenRecipientValues([plain, { to: H }], { user, redactionService: service, listPath: 'events' })
      )
    ).to.equal("Hidden values can't be saved: events.1.to. Leave hidden fields out.");

    const kept = await withoutHiddenRecipientValues([plain, masked], {
      user,
      redactionService: service,
      listPath: 'events',
    });
    expect(kept[0]).to.equal(plain);
  });

  it("keeps an unrestricted caller's masked values, which are their own", async () => {
    const triggers = [masked, { to: H }];

    expect(
      await withoutHiddenRecipientValues(triggers, { user, redactionService: redactionService(UNRESTRICTED_POLICY) })
    ).to.equal(triggers);
    expect(await withoutHiddenRecipientValues(triggers, { user })).to.equal(triggers);
  });

  it('looks up the policy only when a recipient or the actor holds a masked value', async () => {
    const service = redactionService(RESTRICTED);
    const triggers = [{ to: { subscriberId: 'sub-1', email: 'ada@example.com' }, actor: 'actor-1' }];

    expect(await withoutHiddenRecipientValues(triggers, { user, redactionService: service })).to.equal(triggers);
    expect(service.lookups).to.equal(0);
  });
});

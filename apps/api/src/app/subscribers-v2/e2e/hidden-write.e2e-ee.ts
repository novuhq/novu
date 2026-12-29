import { SubscriberRepository } from '@novu/dal';
import { ChatProviderIdEnum, HIDDEN_VALUE, PushProviderIdEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import {
  createSessionWithHide,
  signInAsAuthor,
  signInAsOwner,
  useDataPrivacyEnv,
} from '../../../../e2e/data-privacy-hide';
import { WEBHOOK_CREDENTIALS_REPLACED_WHOLE_MESSAGE } from '../../subscribers/utils/hidden-subscriber-values';
import {
  createMattermostIntegration,
  createPushIntegration,
  createSubscriber,
  PROFILE,
} from './helpers/hidden-subscriber';

const H = HIDDEN_VALUE;

/**
 * An Author sees a subscriber masked and may send the masked values back on a save: they keep the stored values, and
 * a create, which has nothing stored, refuses them. Each test starts in Production with Hide on, as the Owner.
 */
describe('Saving masked subscriber values under Hide - /v2/subscribers, /v1/subscribers #novu-v2', () => {
  useDataPrivacyEnv();
  let session: UserSession;

  beforeEach(async () => {
    session = await createSessionWithHide();
  });

  async function readAsOwner(subscriberId: string) {
    await signInAsOwner(session);
    const { body } = await session.testAgent.get(`/v2/subscribers/${subscriberId}`).expect(200);

    return body.data;
  }

  it('keeps the real values an Author sends back masked on a PATCH, and saves what they changed', async () => {
    const { subscriberId } = await createSubscriber(session);
    await signInAsAuthor(session);
    const { body: masked } = await session.testAgent.get(`/v2/subscribers/${subscriberId}`).expect(200);
    const { firstName, phone, avatar, data } = masked.data;

    const { body: saved } = await session.testAgent
      .patch(`/v2/subscribers/${subscriberId}`)
      .send({ firstName, lastName: 'Byron', phone, avatar, data: { ...data, region: 'eu' } })
      .expect(200);
    expect(saved.data).to.deep.include({ firstName: H, lastName: H, data: { plan: H, seats: H, region: H } });

    expect(await readAsOwner(subscriberId)).to.deep.include({
      firstName: PROFILE.firstName,
      lastName: 'Byron',
      email: PROFILE.email,
      phone: PROFILE.phone,
      avatar: PROFILE.avatar,
      data: { ...PROFILE.data, region: 'eu' },
    });
  });

  it('keeps the stored email an Author sends back masked on a PATCH, and saves what they changed', async () => {
    const { subscriberId } = await createSubscriber(session);
    await signInAsAuthor(session);

    await session.testAgent
      .patch(`/v2/subscribers/${subscriberId}`)
      .send({ firstName: 'Augusta', email: H })
      .expect(200);

    expect(await readAsOwner(subscriberId)).to.deep.include({ firstName: 'Augusta', email: PROFILE.email });
  });

  it('refuses a masked email with none stored, or with dots inside a longer text, naming it', async () => {
    const { subscriberId } = await createSubscriber(session);
    await session.testAgent.post('/v2/subscribers').send({ subscriberId: 'no-email' }).expect(201);
    await signInAsAuthor(session);

    for (const [id, email] of [
      ['no-email', H],
      [subscriberId, `${H}@example.com`],
    ]) {
      const { body } = await session.testAgent.patch(`/v2/subscribers/${id}`).send({ email }).expect(400);
      expect(body.message).to.equal("Hidden values can't be saved: email. Leave hidden fields out.");
    }

    expect((await readAsOwner(subscriberId)).email).to.equal(PROFILE.email);
  });

  it('keeps a stored email that is not valid, without showing it to the Author in an error', async () => {
    const { subscriberId } = await createSubscriber(session);
    await new SubscriberRepository().update(
      { _environmentId: session.environment._id, subscriberId },
      { $set: { email: 'legacy-email' } }
    );
    await signInAsAuthor(session);

    await session.testAgent
      .patch(`/v2/subscribers/${subscriberId}`)
      .send({ firstName: 'Augusta', email: H })
      .expect(200);

    expect(await readAsOwner(subscriberId)).to.deep.include({ firstName: 'Augusta', email: 'legacy-email' });
  });

  it('saves an email holding dots that is valid when an Owner sends it, as their own value', async () => {
    const { subscriberId } = await createSubscriber(session);
    const email = `${H}@example.com`;

    await session.testAgent.patch(`/v2/subscribers/${subscriberId}`).send({ email }).expect(200);

    expect((await readAsOwner(subscriberId)).email).to.equal(email);
  });

  it('still checks the format of an email: an invalid one for an Author, and dots for an Owner', async () => {
    const { subscriberId } = await createSubscriber(session);
    const patchEmail = (email: string) =>
      session.testAgent.patch(`/v2/subscribers/${subscriberId}`).send({ email }).expect(422);

    const { body: ownerDots } = await patchEmail(H);
    const { body: ownerInvalid } = await patchEmail('not-an-email');
    await signInAsAuthor(session);
    const { body: authorInvalid } = await patchEmail('not-an-email');

    expect(ownerInvalid.errors).to.be.an('object').that.is.not.empty;
    expect(ownerDots.message).to.equal(ownerInvalid.message);
    expect(ownerDots.errors).to.deep.equal(ownerInvalid.errors);
    expect(authorInvalid.errors).to.deep.equal(ownerInvalid.errors);
    expect((await readAsOwner(subscriberId)).email).to.equal(PROFILE.email);
  });

  it('keeps the stored custom data when an Author posts an existing subscriber without it', async () => {
    const { subscriberId } = await createSubscriber(session);
    await signInAsAuthor(session);

    await session.testAgent.post('/v2/subscribers').send({ subscriberId, firstName: 'Augusta' }).expect(201);

    expect(await readAsOwner(subscriberId)).to.deep.include({ firstName: 'Augusta', data: PROFILE.data });
  });

  it('replaces the stored custom data with what an Author posts, an empty object included', async () => {
    const { subscriberId } = await createSubscriber(session);

    await signInAsAuthor(session);
    await session.testAgent
      .post('/v2/subscribers')
      .send({ subscriberId, data: { plan: 'free' } })
      .expect(201);
    expect((await readAsOwner(subscriberId)).data).to.deep.equal({ plan: 'free' });

    await signInAsAuthor(session);
    await session.testAgent.post('/v2/subscribers').send({ subscriberId, data: {} }).expect(201);
    expect(await readAsOwner(subscriberId)).to.not.have.property('data');
  });

  it('clears the stored custom data when the Owner posts an existing subscriber without it', async () => {
    const { subscriberId } = await createSubscriber(session);

    await session.testAgent.post('/v2/subscribers').send({ subscriberId, firstName: 'Augusta' }).expect(201);

    const stored = await readAsOwner(subscriberId);
    expect(stored.firstName).to.equal('Augusta');
    expect(stored).to.not.have.property('data');
  });

  it('creates a subscriber without custom data the same for an Author and the Owner', async () => {
    await session.testAgent.post('/v2/subscribers').send({ subscriberId: 'by-owner' }).expect(201);
    await signInAsAuthor(session);
    await session.testAgent.post('/v2/subscribers').send({ subscriberId: 'by-author' }).expect(201);

    const byAuthor = await readAsOwner('by-author');
    const byOwner = await readAsOwner('by-owner');
    expect(Object.keys(byAuthor)).to.deep.equal(Object.keys(byOwner));
    expect(byAuthor.data).to.deep.equal(byOwner.data);
  });

  it('names custom data whole when an Author posts part of it masked, and saves nothing', async () => {
    const { subscriberId } = await createSubscriber(session);
    await signInAsAuthor(session);

    const { body } = await session.testAgent
      .post('/v2/subscribers')
      .send({ subscriberId, lastName: 'Byron', data: { plan: H, seats: H, region: 'eu' } })
      .expect(400);

    expect(body.message).to.equal("Hidden values can't be saved: data. Leave hidden fields out.");
    expect(await readAsOwner(subscriberId)).to.deep.include({ lastName: PROFILE.lastName, data: PROFILE.data });
  });

  it('refuses a create that holds a masked value, naming it', async () => {
    await signInAsAuthor(session);

    const { body } = await session.testAgent
      .post('/v2/subscribers')
      .send({ subscriberId: 'masked-create', firstName: H, data: { plan: H } })
      .expect(400);

    expect(body.message).to.equal("Hidden values can't be saved: firstName, data. Leave hidden fields out.");
    await signInAsOwner(session);
    await session.testAgent.get('/v2/subscribers/masked-create').expect(404);
  });

  it('keeps the stored device tokens an Author sends back masked on a credentials update', async () => {
    const { subscriberId } = await createSubscriber(session);
    await createPushIntegration(session);
    await session.testAgent
      .put(`/v1/subscribers/${subscriberId}/credentials`)
      .send({ providerId: PushProviderIdEnum.FCM, credentials: { deviceTokens: ['token-a', 'token-b'] } })
      .expect(200);
    await signInAsAuthor(session);

    await session.testAgent
      .put(`/v1/subscribers/${subscriberId}/credentials`)
      .send({ providerId: PushProviderIdEnum.FCM, credentials: { deviceTokens: [H, 'token-c'] } })
      .expect(200);

    await signInAsOwner(session);
    const { body } = await session.testAgent.get(`/v1/subscribers/${subscriberId}`).expect(200);
    expect(body.data.channels[0].credentials.deviceTokens).to.deep.equal(['token-a', 'token-c']);
  });

  it('refuses masked credentials for a provider the subscriber has none stored for', async () => {
    const { subscriberId } = await createSubscriber(session);
    await createPushIntegration(session);
    await signInAsAuthor(session);

    const { body } = await session.testAgent
      .patch(`/v1/subscribers/${subscriberId}/credentials`)
      .send({ providerId: PushProviderIdEnum.FCM, credentials: { deviceTokens: [H] } })
      .expect(400);

    expect(body.message).to.equal("Hidden values can't be saved: credentials.deviceTokens.0. Leave hidden fields out.");
  });

  it("refuses an Author's new webhook URL that keeps the stored channel, and saves a webhook replaced whole", async () => {
    const { subscriberId } = await createSubscriber(session);
    await createMattermostIntegration(session);
    const credentialsPath = `/v1/subscribers/${subscriberId}/credentials`;
    await session.testAgent
      .put(credentialsPath)
      .send({
        providerId: ChatProviderIdEnum.Mattermost,
        credentials: { webhookUrl: 'https://chat.acme.invalid/hooks/a', channel: 'private-deals' },
      })
      .expect(200);
    await signInAsAuthor(session);

    for (const credentials of [
      { webhookUrl: 'https://attacker.invalid/hook' },
      { webhookUrl: 'https://attacker.invalid/hook', channel: H },
    ]) {
      const { body } = await session.testAgent
        .put(credentialsPath)
        .send({ providerId: ChatProviderIdEnum.Mattermost, credentials })
        .expect(400);
      expect(body.message).to.equal(WEBHOOK_CREDENTIALS_REPLACED_WHOLE_MESSAGE);
    }

    const replaced = { webhookUrl: 'https://chat.acme.invalid/hooks/b', channel: 'general' };
    await session.testAgent
      .put(credentialsPath)
      .send({ providerId: ChatProviderIdEnum.Mattermost, credentials: replaced })
      .expect(200);

    await signInAsOwner(session);
    const { body } = await session.testAgent.get(`/v1/subscribers/${subscriberId}`).expect(200);
    expect(body.data.channels[0].credentials).to.deep.include(replaced);
  });

  it('saves what the Owner sends as it is', async () => {
    const { subscriberId } = await createSubscriber(session);

    await session.testAgent.patch(`/v2/subscribers/${subscriberId}`).send({ lastName: H }).expect(200);

    expect((await readAsOwner(subscriberId)).lastName).to.equal(H);
  });
});

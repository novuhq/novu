import { HIDDEN_VALUE, PushProviderIdEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import {
  apiKeyHeader,
  createSessionWithHide,
  signInAsAuthor,
  signInAsOwner,
  useDataPrivacyEnv,
} from '../../../../e2e/data-privacy-hide';
import { createPushIntegration, createSubscriber, PROFILE, storeInAppMessage } from './helpers/hidden-subscriber';

const H = HIDDEN_VALUE;
const HIDDEN_PROFILE = {
  firstName: H,
  lastName: H,
  email: H,
  phone: H,
  avatar: H,
  locale: PROFILE.locale,
  timezone: PROFILE.timezone,
  data: { plan: H, seats: H },
};
const PROFILE_HIDDEN = ['firstName', 'lastName', 'email', 'phone', 'avatar'];

/** The note of a masked subscriber: its order follows the response's keys, so only the members are compared. */
function expectProfileNote(note: { hidden: string[]; wholeBlocks: string[]; filtered: unknown[] }) {
  expect(note.hidden).to.have.members(PROFILE_HIDDEN);
  expect(note.wholeBlocks).to.have.members(['data']);
  expect(note.filtered).to.deep.equal([]);
}

/**
 * Hide applies in Production to members who are neither Owners nor Admins. Each test starts in Production with Hide on,
 * signed in as the Owner who turned it on.
 */
describe('Subscribers under Hide - /v2/subscribers, /v1/subscribers, /v2/topics #novu-v2', () => {
  useDataPrivacyEnv();
  let session: UserSession;

  beforeEach(async () => {
    session = await createSessionWithHide();
  });

  it('shows an Author a subscriber with the profile and custom data hidden, keys and IDs kept', async () => {
    const { subscriberId } = await createSubscriber(session);
    await signInAsAuthor(session);

    const { body } = await session.testAgent.get(`/v2/subscribers/${subscriberId}`).expect(200);

    expect(body.data).to.deep.include({ subscriberId, ...HIDDEN_PROFILE });
    expectProfileNote(body.data.redaction);

    const { body: list } = await session.testAgent.get('/v2/subscribers').query({ subscriberId }).expect(200);
    expect(list.data).to.have.length(1);
    expect(list.data[0]).to.deep.include({ subscriberId, ...HIDDEN_PROFILE });
    expectProfileNote(list.data[0].redaction);
  });

  it('shows an Author the v1 credentials response with the channel credentials hidden as a block', async () => {
    const { subscriberId } = await createSubscriber(session);
    await createPushIntegration(session);
    await signInAsAuthor(session);

    const { body } = await session.testAgent
      .put(`/v1/subscribers/${subscriberId}/credentials`)
      .send({ providerId: PushProviderIdEnum.FCM, credentials: { deviceTokens: ['token-a', 'token-b'] } })
      .expect(200);

    expect(body.data).to.deep.include({ subscriberId, ...HIDDEN_PROFILE });
    expect(body.data.channels).to.have.length(1);
    expect(body.data.channels[0]).to.deep.include({
      providerId: PushProviderIdEnum.FCM,
      credentials: { deviceTokens: [H, H] },
    });
    expect(body.data.redaction.hidden).to.have.members(PROFILE_HIDDEN);
    expect(body.data.redaction.wholeBlocks).to.have.members(['channels.0.credentials', 'data']);

    await signInAsOwner(session);
    const { body: owner } = await session.testAgent.get(`/v1/subscribers/${subscriberId}`).expect(200);
    expect(owner.data.channels[0].credentials.deviceTokens).to.deep.equal(['token-a', 'token-b']);
  });

  it('shows the Owner and an API key the real values', async () => {
    const { subscriberId } = await createSubscriber(session);

    const { body: owner } = await session.testAgent.get(`/v2/subscribers/${subscriberId}`).expect(200);
    expect(owner.data).to.deep.include({ subscriberId, ...PROFILE });
    expect(owner.data.redaction).to.equal(undefined);

    await signInAsAuthor(session);
    const { body: apiKey } = await session.testAgent
      .get(`/v2/subscribers/${subscriberId}`)
      .set('Authorization', apiKeyHeader(session))
      .expect(200);
    expect(apiKey.data).to.deep.include({ subscriberId, ...PROFILE });
    expect(apiKey.data.redaction).to.equal(undefined);
  });

  it("shows an Author their own subscribers, the dashboard's testers, as they are, and hides everyone else's", async () => {
    const ownIds = [session.user._id, `novu-dashboard-web-chat:${session.user._id}`];
    const { subscriberId: otherMembersTester } = await createSubscriber(
      session,
      'novu-dashboard-web-chat:other-member'
    );
    await signInAsAuthor(session);

    for (const subscriberId of ownIds) {
      const path = `/v2/subscribers/${encodeURIComponent(subscriberId)}`;
      // The dashboard creates the tester as the member and saves back what it showed: nothing is masked either way.
      await createSubscriber(session, subscriberId);

      const { body } = await session.testAgent.get(path).expect(200);
      expect(body.data).to.deep.include({ subscriberId, ...PROFILE });
      expect(body.data.redaction).to.equal(undefined);

      const { body: saved } = await session.testAgent
        .patch(path)
        .send({ firstName: body.data.firstName, phone: '+15550199' })
        .expect(200);
      expect(saved.data).to.deep.include({ subscriberId, firstName: PROFILE.firstName, phone: '+15550199' });
    }

    const { body: other } = await session.testAgent
      .get(`/v2/subscribers/${encodeURIComponent(otherMembersTester)}`)
      .expect(200);
    expect(other.data).to.deep.include({ subscriberId: otherMembersTester, ...HIDDEN_PROFILE });
    expectProfileNote(other.data.redaction);
  });

  it('shows an Author the real values in Development', async () => {
    await session.switchToDevEnvironment();
    const { subscriberId } = await createSubscriber(session);
    await signInAsAuthor(session);

    const { body } = await session.testAgent.get(`/v2/subscribers/${subscriberId}`).expect(200);

    expect(body.data).to.deep.include({ subscriberId, ...PROFILE });
    expect(body.data.redaction).to.equal(undefined);
  });

  it('shows an Author topic subscribers with names, email and avatar hidden', async () => {
    const { subscriberId } = await createSubscriber(session);
    await signInAsAuthor(session);
    const hiddenSubscriber = { subscriberId, firstName: H, lastName: H, email: H, avatar: H };

    const { body: created } = await session.testAgent
      .post('/v2/topics/hidden-topic/subscriptions')
      .send({ subscriberIds: [subscriberId] })
      .expect(201);
    expect(created.data[0].subscriber).to.deep.include(hiddenSubscriber);
    expect(created.data[0].redaction.hidden).to.have.members([
      'subscriber.firstName',
      'subscriber.lastName',
      'subscriber.email',
      'subscriber.avatar',
    ]);

    const { body: topicSubscriptions } = await session.testAgent
      .get('/v2/topics/hidden-topic/subscriptions')
      .expect(200);
    expect(topicSubscriptions.data[0].subscriber).to.deep.include(hiddenSubscriber);
    expect(topicSubscriptions.data[0].topic.key).to.equal('hidden-topic');

    const { body: subscriberTopics } = await session.testAgent
      .get(`/v2/subscribers/${subscriberId}/subscriptions`)
      .expect(200);
    expect(subscriberTopics.data[0].subscriber).to.deep.include(hiddenSubscriber);

    const { body: deleted } = await session.testAgent
      .delete('/v2/topics/hidden-topic/subscriptions')
      .send({ subscriberIds: [subscriberId] })
      .expect(200);
    expect(deleted.data[0].subscriber).to.deep.include(hiddenSubscriber);
  });

  it('shows an Author in-app notifications with content, actions and data hidden, read state kept', async () => {
    const subscriber = await createSubscriber(session);
    const message = await storeInAppMessage(session, subscriber);
    await signInAsAuthor(session);

    const { body } = await session.testAgent
      .get(`/v2/subscribers/${subscriber.subscriberId}/notifications`)
      .expect(200);

    expect(body.data).to.have.length(1);
    expect(body.data[0]).to.deep.include({
      id: message._id,
      subject: H,
      body: H,
      isRead: false,
      data: { orderId: H },
      redirect: { url: H },
      primaryAction: { label: H, isCompleted: false, redirect: { url: H } },
    });
    expect(body.data[0].to).to.deep.include({ subscriberId: subscriber.subscriberId, firstName: H, lastName: H });

    const { body: read } = await session.testAgent
      .patch(`/v2/subscribers/${subscriber.subscriberId}/notifications/${message._id}/read`)
      .expect(200);
    expect(read.data).to.deep.include({ id: message._id, subject: H, body: H, isRead: true });
  });

  it('hides each class on its own: with Subscriber details unchecked, names stay and content is hidden', async () => {
    const contentOnly = await createSessionWithHide({ payload: 'off', messageContent: true, subscriber: false });
    const subscriber = await createSubscriber(contentOnly);
    await storeInAppMessage(contentOnly, subscriber);
    await signInAsAuthor(contentOnly);

    const { body: profile } = await contentOnly.testAgent.get(`/v2/subscribers/${subscriber.subscriberId}`).expect(200);
    expect(profile.data).to.deep.include({ subscriberId: subscriber.subscriberId, ...PROFILE });
    expect(profile.data.redaction).to.equal(undefined);

    const { body } = await contentOnly.testAgent
      .get(`/v2/subscribers/${subscriber.subscriberId}/notifications`)
      .expect(200);
    expect(body.data[0]).to.deep.include({ subject: H, body: H, data: { orderId: H } });
    expect(body.data[0].to).to.deep.include({ firstName: PROFILE.firstName, lastName: PROFILE.lastName });
  });
});

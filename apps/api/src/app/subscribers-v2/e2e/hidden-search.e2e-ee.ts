import { HIDDEN_SORT_MESSAGE } from '@novu/application-generic';
import { HIDDEN_SEARCH_MESSAGE, HIDDEN_VALUE } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import {
  apiKeyHeader,
  createSessionWithHide,
  signInAsAuthor,
  useDataPrivacyEnv,
} from '../../../../e2e/data-privacy-hide';
import { createSubscriber, PROFILE } from './helpers/hidden-subscriber';

/**
 * An Author can't find a subscriber by a value Hide masks from them, so searching by email, phone or name is refused;
 * the subscriber ID stays searchable. Each test starts in Production with Hide on, as the Owner.
 */
describe('Searching subscribers under Hide - /v2/subscribers #novu-v2', () => {
  useDataPrivacyEnv();
  let session: UserSession;
  let subscriberId: string;

  beforeEach(async () => {
    session = await createSessionWithHide();
    ({ subscriberId } = await createSubscriber(session));
  });

  for (const [field, value] of [
    ['email', PROFILE.email],
    ['phone', PROFILE.phone],
    ['name', PROFILE.firstName],
  ]) {
    it(`refuses an Author's search by ${field}`, async () => {
      await signInAsAuthor(session);

      const { body } = await session.testAgent
        .get('/v2/subscribers')
        .query({ [field]: value })
        .expect(403);

      expect(body.message).to.equal(HIDDEN_SEARCH_MESSAGE);
    });
  }

  it("refuses an Author's sort by email, which ranks subscribers by the hidden value, and keeps the dashboard's sorts", async () => {
    await signInAsAuthor(session);

    const { body } = await session.testAgent.get('/v2/subscribers').query({ orderBy: 'email' }).expect(403);
    expect(body.message).to.equal(HIDDEN_SORT_MESSAGE);

    for (const orderBy of ['_id', 'updatedAt']) {
      await session.testAgent.get('/v2/subscribers').query({ orderBy }).expect(200);
    }
  });

  it('finds the subscriber by ID for an Author, masked', async () => {
    await signInAsAuthor(session);

    const { body } = await session.testAgent.get('/v2/subscribers').query({ subscriberId }).expect(200);

    expect(body.data.map((item) => [item.subscriberId, item.email])).to.deep.equal([[subscriberId, HIDDEN_VALUE]]);
  });

  it('lets the Owner and an API key search by email', async () => {
    const { body: owner } = await session.testAgent.get('/v2/subscribers').query({ email: PROFILE.email }).expect(200);
    expect(owner.data.map((item) => item.subscriberId)).to.deep.equal([subscriberId]);

    await signInAsAuthor(session);
    const { body: apiKey } = await session.testAgent
      .get('/v2/subscribers')
      .query({ email: PROFILE.email })
      .set('Authorization', apiKeyHeader(session))
      .expect(200);
    expect(apiKey.data.map((item) => item.email)).to.deep.equal([PROFILE.email]);
  });

  it('lets an Author search by email in Development', async () => {
    await session.switchToDevEnvironment();
    const { subscriberId: developmentSubscriberId } = await createSubscriber(session);
    await signInAsAuthor(session);

    const { body } = await session.testAgent.get('/v2/subscribers').query({ email: PROFILE.email }).expect(200);

    expect(body.data.map((item) => item.subscriberId)).to.deep.equal([developmentSubscriberId]);
  });

  it("refuses an Author's notifications filter by data", async () => {
    await signInAsAuthor(session);

    const { body } = await session.testAgent
      .get(`/v2/subscribers/${subscriberId}/notifications`)
      .query({ data: JSON.stringify({ orderId: 'order-1' }) })
      .expect(403);

    expect(body.message).to.equal(HIDDEN_SEARCH_MESSAGE);
  });

  for (const key of ['data', 'payload']) {
    it(`refuses an Author's notifications count filtered by ${key}, and keeps the other count filters`, async () => {
      await signInAsAuthor(session);
      const countPath = `/v2/subscribers/${subscriberId}/notifications/count`;

      const { body } = await session.testAgent
        .get(countPath)
        .query({ filters: JSON.stringify([{ read: false }, { [key]: { otp: '4821' } }]) })
        .expect(403);
      expect(body.message).to.equal(HIDDEN_SEARCH_MESSAGE);

      await session.testAgent
        .get(countPath)
        .query({ filters: JSON.stringify([{ read: false }]) })
        .expect(200);
    });
  }
});

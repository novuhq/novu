import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import {
  apiKeyHeader,
  createSessionWithHide,
  signInAsAuthor,
  useDataPrivacyEnv,
} from '../../../../e2e/data-privacy-hide';

const REFUSED = "Subscriber tokens can't be created while Hide is on for your role. Owners and Admins can create them.";

/**
 * A subscriber token opens an Inbox session, which shows the subscriber's notifications unmasked, so a caller Hide
 * restricts can't create one. Each test starts in Production with Hide on, as the Owner.
 */
describe('Creating subscriber tokens under Hide - /v2/subscribers/:subscriberId/tokens (POST) #novu-v2', () => {
  useDataPrivacyEnv({ IS_SUBSCRIBER_TOKENS_ENABLED: 'true' });
  let session: UserSession;

  beforeEach(async () => {
    session = await createSessionWithHide();
  });

  function mint(authorization?: string) {
    const request = session.testAgent.post('/v2/subscribers/hidden-token-subscriber/tokens');

    return authorization ? request.set('Authorization', authorization) : request;
  }

  it('refuses an Author in Production', async () => {
    await signInAsAuthor(session);

    const { body } = await mint().send({}).expect(403);

    expect(body.message).to.equal(REFUSED);
  });

  it('creates a token for the Owner and for an API key', async () => {
    const { body: owner } = await mint().send({}).expect(201);
    const { body: apiKey } = await mint(apiKeyHeader(session)).send({}).expect(201);

    expect(owner.data.token).to.be.a('string').and.not.be.empty;
    expect(apiKey.data.token).to.be.a('string').and.not.be.empty;
  });

  it('creates a token for an Author in Development', async () => {
    await session.switchToDevEnvironment();
    await signInAsAuthor(session);

    const { body } = await mint().send({}).expect(201);

    expect(body.data.token).to.be.a('string').and.not.be.empty;
  });
});

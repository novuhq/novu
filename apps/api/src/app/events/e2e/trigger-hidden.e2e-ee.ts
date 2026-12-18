import { HIDDEN_VALUE, StepTypeEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';
import {
  apiKeyHeader,
  createSessionWithHide,
  signInAsAuthor,
  signInAsOwner,
  useDataPrivacyEnv,
} from '../../../../e2e/data-privacy-hide';
import { createSubscriber, PROFILE } from '../../subscribers-v2/e2e/helpers/hidden-subscriber';
import { ParseEventRequest, ParseEventRequestMulticastCommand } from '../usecases/parse-event-request';

const H = HIDDEN_VALUE;

/**
 * An Author sees a subscriber masked, and a trigger copied from what they see would save the masks onto the subscriber
 * (the worker saves `to` and `actor`), so the API leaves the masked fields out of the trigger it queues. No worker runs
 * here, so the tests check what the API hands the trigger use case. Each test starts in Production with Hide on, as
 * the Owner.
 */
describe('Triggering with masked recipients under Hide - /v1/events/trigger #novu-v2', () => {
  useDataPrivacyEnv();
  let session: UserSession;
  let workflowId: string;
  let subscriberId: string;
  let maskedRecipient: Record<string, unknown>;

  beforeEach(async () => {
    session = await createSessionWithHide();
    // Production has no feeds or layouts of its own.
    const template = await session.createTemplate({
      noFeedId: true,
      noLayoutId: true,
      steps: [{ type: StepTypeEnum.IN_APP, content: 'Hello' }],
    });
    workflowId = template.triggers[0].identifier;
    ({ subscriberId } = await createSubscriber(session));
    await signInAsAuthor(session);
    const { body } = await session.testAgent.get(`/v2/subscribers/${subscriberId}`).expect(200);
    const { firstName, lastName, email, phone, avatar, data } = body.data;
    maskedRecipient = { subscriberId, firstName, lastName, email, phone, avatar, data, locale: 'fr-FR' };
  });

  /** The commands the API hands the trigger use case from here on, one per trigger. */
  function watchTriggers(): () => ParseEventRequestMulticastCommand[] {
    const spy = sinon.spy(ParseEventRequest.prototype, 'execute');

    return () => spy.args.map(([command]) => command as ParseEventRequestMulticastCommand);
  }

  it("leaves out an Author's masked recipient and actor fields, so the subscriber keeps its stored values", async () => {
    const triggers = watchTriggers();

    await session.testAgent
      .post('/v1/events/trigger')
      .send({ name: workflowId, to: maskedRecipient, actor: { subscriberId: 'actor-1', firstName: H } })
      .expect(201);

    const [command] = triggers();
    expect(command.to).to.deep.equal({ subscriberId, locale: 'fr-FR' });
    expect(command.actor).to.deep.equal({ subscriberId: 'actor-1' });
    await signInAsOwner(session);
    const { body: stored } = await session.testAgent.get(`/v2/subscribers/${subscriberId}`).expect(200);
    expect(stored.data).to.deep.include({ firstName: PROFILE.firstName, email: PROFILE.email, data: PROFILE.data });
  });

  it("leaves out an Author's masked fields in each event of a bulk trigger", async () => {
    const triggers = watchTriggers();

    await session.testAgent
      .post('/v1/events/trigger/bulk')
      .send({
        events: [
          { name: workflowId, payload: {}, to: [maskedRecipient, 'other-subscriber'] },
          { name: workflowId, payload: {}, to: subscriberId },
        ],
      })
      .expect(201);

    expect(triggers().map((command) => command.to)).to.deep.equal([
      [{ subscriberId, locale: 'fr-FR' }, 'other-subscriber'],
      subscriberId,
    ]);
  });

  it("leaves out an Author's masked actor fields on a broadcast", async () => {
    const triggers = watchTriggers();

    await session.testAgent
      .post('/v1/events/trigger/broadcast')
      .send({ name: workflowId, payload: {}, actor: { subscriberId: 'actor-1', firstName: H, data: { plan: H } } })
      .expect(201);

    expect(triggers()[0].actor).to.deep.equal({ subscriberId: 'actor-1' });
  });

  it('refuses a recipient that is only a masked value, or left without a subscriber ID', async () => {
    const triggers = watchTriggers();

    const { body: bare } = await session.testAgent
      .post('/v1/events/trigger')
      .send({ name: workflowId, to: H })
      .expect(400);
    const { body: bulk } = await session.testAgent
      .post('/v1/events/trigger/bulk')
      .send({
        events: [
          { name: workflowId, to: subscriberId },
          { name: workflowId, to: { subscriberId: H, email: H } },
        ],
      })
      .expect(400);

    expect(bare.message).to.equal("Hidden values can't be saved: to. Leave hidden fields out.");
    expect(bulk.message).to.equal("Hidden values can't be saved: events.1.to. Leave hidden fields out.");
    expect(triggers()).to.deep.equal([]);
  });

  it('keeps what an API key sends, as its own values', async () => {
    const triggers = watchTriggers();

    await session.testAgent
      .post('/v1/events/trigger')
      .set('Authorization', apiKeyHeader(session))
      .send({ name: workflowId, to: maskedRecipient })
      .expect(201);

    expect(triggers()[0].to).to.deep.equal(maskedRecipient);
    expect(maskedRecipient).to.deep.include({ firstName: H, email: H });
  });
});

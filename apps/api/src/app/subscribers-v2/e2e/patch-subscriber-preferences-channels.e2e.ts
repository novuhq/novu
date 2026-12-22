import { UserSession } from '@novu/testing';
import { expect } from 'chai';

describe('Subscriber preference channels - /v2/subscribers/:subscriberId/preferences (PATCH) #novu-v2', () => {
  let session: UserSession;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await session.testAgent.post('/v2/subscribers').send({ subscriberId: 'alice' }).expect(201);
    await session.testAgent.post('/v2/subscribers').send({ subscriberId: 'bob' }).expect(201);
    await createWorkflow('first');
    await createWorkflow('second');
  });

  async function createWorkflow(workflowId: string) {
    await session.testAgent
      .post('/v2/workflows')
      .send({
        name: workflowId,
        workflowId,
        active: true,
        __source: 'editor',
        steps: [{ name: 'Email', type: 'email', controlValues: { subject: 'Hello', body: 'Hello' } }],
      })
      .expect(201);
  }

  async function globalEmail(subscriberId: string): Promise<boolean> {
    const { body } = await session.testAgent.get(`/v2/subscribers/${subscriberId}/preferences`).expect(200);

    return body.data.global.channels.email;
  }

  it('should ignore unknown fields in channels', async () => {
    await session.testAgent
      .patch('/v2/subscribers/alice/preferences')
      .send({ channels: { email: false, subscriberId: 'bob' } })
      .expect(200);

    expect({ alice: await globalEmail('alice'), bob: await globalEmail('bob') }).to.deep.equal({
      alice: false,
      bob: true,
    });
  });

  it('should ignore unknown fields in channels of a bulk update', async () => {
    await session.testAgent
      .patch('/v2/subscribers/alice/preferences/bulk')
      .send({ preferences: [{ workflowId: 'first', channels: { email: false, workflowId: 'second' } }] })
      .expect(200);

    const { body } = await session.testAgent.get('/v2/subscribers/alice/preferences').expect(200);
    const emailByWorkflow = Object.fromEntries(
      body.data.workflows.map(({ workflow, channels }) => [workflow.identifier, channels.email])
    );

    expect(emailByWorkflow).to.deep.equal({ first: false, second: true });
  });

  it('should reject a channel that is not a boolean', async () => {
    await session.testAgent
      .patch('/v2/subscribers/alice/preferences')
      .send({ channels: { email: 'no' } })
      .expect(422);
    await session.testAgent
      .patch('/v2/subscribers/alice/preferences/bulk')
      .send({ preferences: [{ workflowId: 'first', channels: { email: 'no' } }] })
      .expect(422);
  });
});

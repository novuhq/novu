import { EnvironmentEntity, EnvironmentRepository } from '@novu/dal';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

describe('Writes outside Development by auth scheme #novu-v2', () => {
  let session: UserSession;
  let prodEnv: EnvironmentEntity;
  const environmentRepository = new EnvironmentRepository();

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();

    const environment = await environmentRepository.findOne({
      _parentId: session.environment._id,
      _organizationId: session.organization._id,
    });
    if (!environment) {
      throw new Error('Production environment not found');
    }
    prodEnv = environment;
  });

  function workflowDto(workflowId: string) {
    return {
      name: 'Guarded workflow',
      workflowId,
      active: true,
      __source: 'editor',
      steps: [{ name: 'Email', type: 'email', controlValues: { subject: 'Hello', body: 'Hello' } }],
    };
  }

  const prodApiKey = () => `ApiKey ${prodEnv.apiKeys[0].key}`;

  /** Creates the workflow in Development and publishes it, both as a member. */
  async function publishWorkflow(workflowId: string) {
    await session.testAgent.post('/v2/workflows').send(workflowDto(workflowId)).expect(201);
    const { body } = await session.testAgent
      .post(`/v2/environments/${prodEnv._id}/publish`)
      .send({ sourceEnvironmentId: session.environment._id })
      .expect(200);

    expect(body.data.summary.failed).to.equal(0);
  }

  async function publishWorkflowStep(workflowId: string): Promise<string> {
    await publishWorkflow(workflowId);
    const { body } = await session.testAgent.get(`/v2/workflows/${workflowId}`).expect(200);

    return body.data.steps[0].stepId;
  }

  it('refuses a member writing workflows, layouts and agents directly to Production', async () => {
    await publishWorkflow('guarded');
    await session.switchToProdEnvironment();

    const { body } = await session.testAgent.post('/v2/workflows').send(workflowDto('direct')).expect(403);
    expect(body.message).to.contain('development environment');

    await session.testAgent.put('/v2/workflows/guarded').send(workflowDto('guarded')).expect(403);
    await session.testAgent.patch('/v2/workflows/guarded').send({ name: 'Renamed' }).expect(403);
    await session.testAgent.patch('/v2/workflows/guarded').send({ active: false, name: 'Renamed' }).expect(403);
    await session.testAgent.post('/v2/workflows/guarded/duplicate').send({ name: 'Copy' }).expect(403);
    await session.testAgent.delete('/v2/workflows/guarded').expect(403);

    await session.testAgent.post('/v2/layouts').send({ layoutId: 'direct', name: 'Direct' }).expect(403);
    await session.testAgent.delete('/v2/layouts/direct').expect(403);

    await session.testAgent.post('/v1/agents').send({ name: 'Direct', identifier: 'direct' }).expect(403);
    await session.testAgent.delete('/v1/agents/direct').expect(403);
  });

  it('refuses a member writing step controls directly to Production through the bridge route', async () => {
    const stepId = await publishWorkflowStep('controls');
    const url = `/v1/bridge/controls/controls/${stepId}`;
    const variables = { subject: 'Changed', body: 'Hello' };

    await session.testAgent.put(url).send({ variables }).expect(200);

    await session.switchToProdEnvironment();
    await session.testAgent.put(url).send({ variables }).expect(403);
    await session.testAgent.put(url).set('authorization', prodApiKey()).send({ variables }).expect(200);
  });

  it('lets a member pause and enable a workflow in Production', async () => {
    await publishWorkflow('paused');
    await session.switchToProdEnvironment();

    const { body } = await session.testAgent.patch('/v2/workflows/paused').send({ active: false }).expect(200);
    expect(body.data.active).to.equal(false);

    await session.testAgent.patch('/v2/workflows/paused').send({ active: true }).expect(200);
  });

  it('lets the Production API key write there directly', async () => {
    const authorization = prodApiKey();

    await session.testAgent
      .post('/v2/workflows')
      .set('authorization', authorization)
      .send(workflowDto('by-key'))
      .expect(201);
    await session.testAgent
      .patch('/v2/workflows/by-key')
      .set('authorization', authorization)
      .send({ name: 'Renamed' })
      .expect(200);
    await session.testAgent.delete('/v2/workflows/by-key').set('authorization', authorization).expect(204);
    await session.testAgent
      .post('/v2/layouts')
      .set('authorization', authorization)
      .send({ layoutId: 'by-key', name: 'By key' })
      .expect(201);
  });
});

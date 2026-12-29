import { EnvironmentRepository } from '@novu/dal';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

describe('Patch workflow body - /v2/workflows/:workflowId (PATCH) #novu-v2', () => {
  const environmentRepository = new EnvironmentRepository();

  it('should ignore a user sent in the body', async () => {
    const session = new UserSession();
    await session.initialize();
    const production = await environmentRepository.findOne({
      _parentId: session.environment._id,
      _organizationId: session.organization._id,
    });
    if (!production) {
      throw new Error('Production environment not found');
    }

    await session.testAgent
      .post('/v2/workflows')
      .send({
        name: 'Original',
        workflowId: 'patched',
        active: true,
        __source: 'editor',
        steps: [{ name: 'Email', type: 'email', controlValues: { subject: 'Hello', body: 'Hello' } }],
      })
      .expect(201);
    await session.testAgent
      .post(`/v2/environments/${production._id}/publish`)
      .send({ sourceEnvironmentId: session.environment._id })
      .expect(200);

    await session.testAgent
      .patch('/v2/workflows/patched')
      .send({
        name: 'Renamed',
        user: { _id: session.user._id, organizationId: session.organization._id, environmentId: production._id },
      })
      .expect(200);

    const { body: inDevelopment } = await session.testAgent.get('/v2/workflows/patched').expect(200);
    await session.switchToProdEnvironment();
    const { body: inProduction } = await session.testAgent.get('/v2/workflows/patched').expect(200);

    expect({ development: inDevelopment.data.name, production: inProduction.data.name }).to.deep.equal({
      development: 'Renamed',
      production: 'Original',
    });
  });
});

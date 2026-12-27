import { EnvironmentRepository } from '@novu/dal';
import { EnvironmentEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

describe('Update Environment parentId ownership - PUT /environments/:environmentId #novu-v2', () => {
  let session: UserSession;
  let productionId: string;
  const environmentRepository = new EnvironmentRepository();

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();

    const production = await environmentRepository.findOne({
      _organizationId: session.organization._id,
      name: EnvironmentEnum.PRODUCTION,
    });
    if (!production) throw new Error('Expected a Production environment');
    productionId = production._id;
  });

  async function getStoredParentId() {
    const stored = await environmentRepository.findOne({ _id: productionId });

    return stored?._parentId;
  }

  it('should reject a parent environment of another organization', async () => {
    const otherSession = new UserSession();
    await otherSession.initialize();
    expect(otherSession.organization._id).to.not.equal(session.organization._id);

    const { status, body } = await session.testAgent
      .put(`/v1/environments/${productionId}`)
      .send({ parentId: otherSession.environment._id, color: '#123456' });

    expect(status).to.equal(400);
    expect(body.message).to.equal('Parent environment not found');
    expect(await getStoredParentId()).to.equal(session.environment._id);

    const stored = await environmentRepository.findOne({ _id: productionId });
    expect(stored?.color, 'the rest of the update must not be saved').to.not.equal('#123456');
  });

  it('should answer the same for a parent environment that does not exist', async () => {
    const { status, body } = await session.testAgent
      .put(`/v1/environments/${productionId}`)
      .send({ parentId: EnvironmentRepository.createObjectId() });

    expect(status).to.equal(400);
    expect(body.message).to.equal('Parent environment not found');
    expect(await getStoredParentId()).to.equal(session.environment._id);
  });

  it('should reject an environment as its own parent', async () => {
    const { status, body } = await session.testAgent
      .put(`/v1/environments/${productionId}`)
      .send({ parentId: productionId });

    expect(status).to.equal(400);
    expect(body.message).to.equal('An environment cannot be its own parent');
    expect(await getStoredParentId()).to.equal(session.environment._id);
  });

  it('should reject an environment as its own parent when the ID is sent in upper case', async () => {
    const { status, body } = await session.testAgent
      .put(`/v1/environments/${productionId}`)
      .send({ parentId: productionId.toUpperCase() });

    expect(status).to.equal(400);
    expect(body.message).to.equal('An environment cannot be its own parent');
    expect(await getStoredParentId()).to.equal(session.environment._id);
  });

  it('should check the parent environment when the name is empty', async () => {
    const { status, body } = await session.testAgent
      .put(`/v1/environments/${productionId}`)
      .send({ name: '', parentId: EnvironmentRepository.createObjectId(), color: '#123456' });

    expect(status).to.equal(400);
    expect(body.message).to.equal('Parent environment not found');

    const stored = await environmentRepository.findOne({ _id: productionId });
    expect(stored?.color, 'the rest of the update must not be saved').to.not.equal('#123456');
  });

  it('should accept a parent environment of the same organization', async () => {
    await environmentRepository.update(
      { _id: productionId, _organizationId: session.organization._id },
      { $unset: { _parentId: 1 } }
    );

    const { status } = await session.testAgent
      .put(`/v1/environments/${productionId}`)
      .send({ parentId: session.environment._id });

    expect(status).to.equal(200);
    expect(await getStoredParentId()).to.equal(session.environment._id);
  });
});

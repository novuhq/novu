import { BaseRepository, EnvironmentEntity, EnvironmentRepository } from '@novu/dal';
import { expect } from 'chai';
import sinon from 'sinon';
import { encodeBase62 } from './base62';
import { resolveEnvironmentForOrganization } from './resolve-environment-for-organization';

describe('resolveEnvironmentForOrganization', () => {
  const organizationId = '507f1f77bcf86cd799439011';
  const internalId = '6615943e7ace93b0540ae377';
  let environmentRepository: sinon.SinonStubbedInstance<EnvironmentRepository>;

  beforeEach(() => {
    environmentRepository = sinon.createStubInstance(EnvironmentRepository);
  });

  afterEach(() => {
    sinon.restore();
  });

  it('loads by internal id', async () => {
    const entity = { _id: internalId, _organizationId: organizationId } as EnvironmentEntity;
    environmentRepository.findOne.resolves(entity);

    const result = await resolveEnvironmentForOrganization(
      environmentRepository as unknown as EnvironmentRepository,
      internalId,
      organizationId
    );

    expect(result).to.equal(entity);
    sinon.assert.calledOnce(environmentRepository.findOne);
    sinon.assert.notCalled(environmentRepository.findEnvironmentByIdentifier);
  });

  it('decodes environment slug before lookup by _id', async () => {
    const encodedId = encodeBase62(internalId);
    const slug = `prod_env_${encodedId}`;
    const entity = { _id: internalId, _organizationId: organizationId } as EnvironmentEntity;
    environmentRepository.findOne.resolves(entity);

    const result = await resolveEnvironmentForOrganization(
      environmentRepository as unknown as EnvironmentRepository,
      slug,
      organizationId
    );

    expect(result).to.equal(entity);
    sinon.assert.calledWith(
      environmentRepository.findOne,
      { _id: internalId, _organizationId: organizationId },
      '-apiKeys'
    );
  });

  it('falls back to identifier lookup when not an internal id', async () => {
    const identifier = 'my-env_env_invalidEncoding123';
    const entity = { _id: internalId, identifier, _organizationId: organizationId } as EnvironmentEntity;
    environmentRepository.findEnvironmentByIdentifier.resolves(entity);

    const result = await resolveEnvironmentForOrganization(
      environmentRepository as unknown as EnvironmentRepository,
      identifier,
      organizationId
    );

    expect(result).to.equal(entity);
    sinon.assert.notCalled(environmentRepository.findOne);
    sinon.assert.calledWith(environmentRepository.findEnvironmentByIdentifier, identifier);
  });

  it('returns null when identifier belongs to another organization', async () => {
    environmentRepository.findEnvironmentByIdentifier.resolves({
      _id: internalId,
      _organizationId: 'other-org',
    } as EnvironmentEntity);

    const result = await resolveEnvironmentForOrganization(
      environmentRepository as unknown as EnvironmentRepository,
      'custom-env-id',
      organizationId
    );

    expect(result).to.equal(null);
  });

  it('does not query Mongo with a non-ObjectId string', async () => {
    const identifier = '{"$ne":""}';
    environmentRepository.findEnvironmentByIdentifier.resolves(null);

    const result = await resolveEnvironmentForOrganization(
      environmentRepository as unknown as EnvironmentRepository,
      identifier,
      organizationId
    );

    expect(result).to.equal(null);
    expect(BaseRepository.isInternalId(identifier)).to.equal(false);
    sinon.assert.notCalled(environmentRepository.findOne);
  });
});

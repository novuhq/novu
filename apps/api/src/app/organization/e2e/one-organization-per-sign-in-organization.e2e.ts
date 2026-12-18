import { randomUUID } from 'node:crypto';
import { CommunityOrganizationRepository } from '@novu/dal';
import { expect } from 'chai';

/**
 * A new sign-in organization's first requests each make its Novu organization with an upsert on `externalId`, often at
 * the same moment, and the request that makes it goes on to create its environments.
 */
describe('One Novu organization per sign-in organization #novu-v2', () => {
  const organizationRepository = new CommunityOrganizationRepository();
  const FIRST_REQUESTS = 10;

  const newExternalId = () => `org_${randomUUID().replace(/-/g, '')}`;

  it('makes one organization when the first requests upsert it at once', async () => {
    const externalId = newExternalId();

    const results = await Promise.all(
      Array.from({ length: FIRST_REQUESTS }, () =>
        organizationRepository.upsert({ externalId }, { externalId, name: `Org ${externalId}` })
      )
    );

    expect(await organizationRepository.count({ externalId })).to.equal(1);
    expect(new Set(results.map((result) => String(result.value?._id))).size).to.equal(1);
    // Only the request that made it creates its environments; the others find it made.
    expect(results.filter((result) => !result.lastErrorObject?.updatedExisting)).to.have.length(1);
  });

  it('refuses a second organization for a sign-in organization, and keeps organizations without one', async () => {
    const externalId = newExternalId();
    await organizationRepository.create({ externalId, name: `Org ${externalId}` });

    const error = await organizationRepository.create({ externalId, name: `Copy of ${externalId}` }).then(
      () => undefined,
      (failure: { code?: number }) => failure
    );
    expect(error?.code).to.equal(11000);

    await organizationRepository.create({ name: `Org ${newExternalId()}` });
    await organizationRepository.create({ name: `Org ${newExternalId()}` });
  });
});
